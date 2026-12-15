/**
 * Minimal Source Map v3 reader for console errors that land in compiled chunks.
 *
 * In development a browser stack points at the module URL, which the resolver
 * already maps to a project file. A production build (or a bundler that serves
 * chunks) names `/_next/static/chunks/foo.js:1:2345` instead: the file is not
 * the source, and the line is meaningless without the map. This decodes the
 * map's VLQ mappings and returns the original source, line and column; when the
 * chunk has no usable map the caller keeps the unresolved frame.
 */

import { resolveSourceFile } from "./console-targets.ts";

export interface SourceMapV3 {
  version?: number;
  sources?: string[];
  sourceRoot?: string;
  mappings?: string;
  /** Index maps are not decoded: the caller keeps the unresolved frame. */
  sections?: unknown[];
  sourcesContent?: Array<string | null>;
}

export interface OriginalPosition {
  /** Source path as written in the map (may carry a scheme or `./`). */
  source: string;
  /** 1-based */
  line: number;
  /** 1-based */
  column: number;
}

export interface MappingSegment {
  generatedLine: number;
  generatedColumn: number;
  sourceIndex: number;
  originalLine: number;
  originalColumn: number;
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function decodeVlq(text: string, start: number): { value: number; next: number } {
  let result = 0;
  let shift = 0;
  let index = start;
  for (; index < text.length; index += 1) {
    const digit = BASE64.indexOf(text[index]);
    if (digit < 0) {
      // A malformed segment ends the value; callers stop at the segment anyway.
      return { value: result, next: index };
    }
    const continuation = (digit & 32) !== 0;
    result += (digit & 31) << shift;
    shift += 5;
    if (!continuation) {
      const negative = (result & 1) === 1;
      const value = result >> 1;
      return { value: negative ? -value : value, next: index + 1 };
    }
  }
  return { value: result, next: index };
}

/** Decodes the `mappings` string into absolute segments. Segments without source are skipped. */
export function decodeMappings(mappings: string): MappingSegment[] {
  const segments: MappingSegment[] = [];
  let sourceIndex = 0;
  let originalLine = 0;
  let originalColumn = 0;

  mappings.split(";").forEach((lineText, generatedLine) => {
    let generatedColumn = 0;
    if (!lineText) return;
    for (const segmentText of lineText.split(",")) {
      if (!segmentText) continue;
      let cursor = 0;
      const first = decodeVlq(segmentText, cursor);
      cursor = first.next;
      generatedColumn += first.value;
      if (cursor >= segmentText.length) continue; // generated-only segment

      const second = decodeVlq(segmentText, cursor);
      cursor = second.next;
      const third = decodeVlq(segmentText, cursor);
      cursor = third.next;
      const fourth = decodeVlq(segmentText, cursor);

      sourceIndex += second.value;
      originalLine += third.value;
      originalColumn += fourth.value;
      segments.push({ generatedLine, generatedColumn, sourceIndex, originalLine, originalColumn });
    }
  });

  return segments;
}

/**
 * Original position for a 1-based generated line and column. Uses the closest
 * segment at or before the column on that line; a line with no segment yields
 * null instead of a neighbouring line's source.
 */
export function originalPositionFor(map: SourceMapV3, line: number, column: number): OriginalPosition | null {
  if (!map.mappings || map.sections) return null;
  const sources = map.sources ?? [];
  const targetLine = Math.max(0, line - 1);
  const targetColumn = Math.max(0, column - 1);
  let best: MappingSegment | null = null;
  for (const segment of decodeMappings(map.mappings)) {
    if (segment.generatedLine !== targetLine) continue;
    if (segment.generatedColumn > targetColumn) continue;
    if (!best || segment.generatedColumn >= best.generatedColumn) best = segment;
  }
  if (!best) return null;
  const source = sources[best.sourceIndex];
  if (!source) return null;
  const root = map.sourceRoot ? map.sourceRoot.replace(/\/?$/, "/") : "";
  const full = source.startsWith(root) || /^[a-z]+:\/\//i.test(source) ? source : `${root}${source}`;
  return { source: full, line: best.originalLine + 1, column: best.originalColumn + 1 };
}

/**
 * Source path from a map resolved against the audited project's files. Handles
 * bundler schemes (`webpack://_N_E/./src/...`, `turbopack://...`) and returns
 * null when no project file matches.
 */
export function mapSourceToProjectPath(
  source: string,
  sourceRoot: string | undefined,
  files: Array<{ filePath: string }>
): string | null {
  const raw = sourceRoot && !/^[a-z]+:\/\//i.test(source) ? `${sourceRoot.replace(/\/?$/, "/")}${source}` : source;
  const direct = resolveSourceFile(raw, files);
  if (direct) return direct;

  const schemes = raw.match(/^[a-z][a-z0-9+.-]*:\/\/[^/]*\/(.*)$/i);
  if (schemes) {
    const tail = schemes[1];
    const viaTail = resolveSourceFile(tail, files);
    if (viaTail) return viaTail;
    const afterDot = tail.includes("./") ? tail.slice(tail.lastIndexOf("./") + 2) : tail;
    return resolveSourceFile(afterDot, files);
  }
  return null;
}

export interface ConsoleFrameLike {
  source: string;
  line: number;
  column?: number;
}

export interface FetchResponseLike {
  ok(): boolean;
  text(): Promise<string>;
}

export type FetchLike = (url: string) => Promise<FetchResponseLike>;

const SOURCE_MAP_COMMENT = /\/\/[#@]\s*sourceMappingURL=([^\s'"]+)/g;

/**
 * Rewrites console frames that point into compiled chunks so they name a
 * project file and its original line. Each chunk and map is fetched once; an
 * error whose chunk has no usable map, or whose map names no project file,
 * keeps its frame. Returns how many frames were resolved.
 */
export async function resolveConsoleErrorsViaSourceMaps(params: {
  errors: ConsoleFrameLike[];
  files: Array<{ filePath: string }>;
  fetch: FetchLike;
  accept: (url: string) => boolean;
}): Promise<number> {
  const chunkCache = new Map<string, string | null>();
  const mapCache = new Map<string, SourceMapV3 | null>();
  let resolved = 0;

  const loadMap = async (url: string): Promise<SourceMapV3 | null> => {
    if (mapCache.has(url)) return mapCache.get(url) ?? null;
    try {
      let text = chunkCache.get(url);
      if (text === undefined) {
        const response = await params.fetch(url);
        text = response.ok() ? await response.text() : null;
        chunkCache.set(url, text);
      }
      const comment = text ? [...text.matchAll(SOURCE_MAP_COMMENT)].pop() : undefined;
      if (!comment) {
        mapCache.set(url, null);
        return null;
      }
      const ref = comment[1].trim();
      let json: string | null = null;
      if (ref.startsWith("data:")) {
        const inline = ref.match(/^data:([^,]*),([\s\S]*)$/);
        if (inline) {
          json = /;base64/i.test(inline[1])
            ? Buffer.from(inline[2], "base64").toString("utf8")
            : decodeURIComponent(inline[2]);
        }
      } else {
        const response = await params.fetch(new URL(ref, url).href);
        json = response.ok() ? await response.text() : null;
      }
      const parsed = json ? (JSON.parse(json) as SourceMapV3) : null;
      mapCache.set(url, parsed);
      return parsed;
    } catch {
      mapCache.set(url, null);
      return null;
    }
  };

  for (const event of params.errors) {
    if (!/^https?:\/\//i.test(event.source)) continue;
    if (!params.accept(event.source)) continue;
    // A frame that already names a project file needs no map.
    if (resolveSourceFile(event.source, params.files)) continue;
    const map = await loadMap(event.source);
    if (!map) continue;
    const position = originalPositionFor(map, event.line, event.column ?? 1);
    if (!position) continue;
    const projectPath = mapSourceToProjectPath(position.source, map.sourceRoot, params.files);
    if (!projectPath) continue;
    event.source = projectPath;
    event.line = position.line;
    event.column = position.column;
    resolved += 1;
  }

  return resolved;
}
