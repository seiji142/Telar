/**
 * Turns a real console error or uncaught exception into a repair target.
 *
 * A console error used to travel as text with no file:line, so it was measured
 * and shown but never offered as something to repair. The runner now keeps the
 * first stack frame and the mapper's file list resolves it: a URL or bundle
 * path is matched against the project's own files, and only a unique match
 * counts.
 *
 * A frame inside `/_next/` (a compiled chunk) or `node_modules` names no source
 * file, so it produces no target instead of a guess.
 */

export interface ConsoleErrorLike {
  level: string;
  message: string;
  source: string;
  line: number;
}

export interface ProjectFileLike {
  filePath: string;
}

export interface ConsoleTarget {
  label: string;
  /** Unique per file and line so two errors do not collapse into one target. */
  selector: string;
  filePath: string;
  line?: number;
  kind: "console";
}

export interface StackFrame {
  source: string;
  line: number;
  column?: number;
}

/** The first frame of a browser stack trace that names a URL and a line. */
export function firstStackFrame(stack: string | undefined): StackFrame | null {
  if (!stack) return null;
  for (const raw of stack.split("\n")) {
    const text = raw.trim();
    if (!text.startsWith("at ")) continue;
    const match = text.match(/([^\s()]+):(\d+):(\d+)\)?$/);
    if (!match) continue;
    const source = match[1];
    if (source.startsWith("node:") || source.startsWith("native")) continue;
    // An inline script or eval frame names no file: `<anonymous>`, `eval code`.
    if (source.startsWith("<") || source === "eval") continue;
    const line = Number(match[2]);
    const column = Number(match[3]);
    if (!Number.isFinite(line) || line <= 0) continue;
    return { source, line, column: Number.isFinite(column) ? column : undefined };
  }
  return null;
}

/** URL or bundle path to a path relative to the project, or null when it is not one. */
function normalizeSource(source: string): string | null {
  let value = source.trim();
  if (!value) return null;
  value = value.split(/[?#]/)[0];

  if (/^https?:\/\//i.test(value)) {
    try {
      value = new URL(value).pathname;
    } catch {
      return null;
    }
  } else if (value.startsWith("webpack-internal://") || value.startsWith("turbopack://")) {
    const marker = value.lastIndexOf("./");
    value = marker >= 0 ? value.slice(marker + 2) : value.slice(value.indexOf("://") + 3);
  }

  value = value.replace(/\\/g, "/").replace(/^\/+/, "");
  try {
    value = decodeURIComponent(value);
  } catch {
    // Keep the raw value: an undecodable path simply will not match a file.
  }
  if (value.startsWith("_next/") || value.startsWith("node_modules/") || value.includes("/node_modules/")) {
    return null;
  }
  return value || null;
}

/**
 * Resolves a script URL or bundle path to one of the project's files. An exact
 * relative path wins; otherwise the longest project path that is a suffix of
 * the URL (Next dev may prefix `/src` or a route group). Two candidates mean
 * the frame is ambiguous: no file.
 */
export function resolveSourceFile(source: string, files: ProjectFileLike[]): string | null {
  const normalized = normalizeSource(source);
  if (!normalized) return null;

  const paths = files.map((file) => file.filePath.replace(/\\/g, "/"));
  if (paths.includes(normalized)) return normalized;

  const candidates = paths.filter((candidate) => normalized.endsWith(`/${candidate}`));
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.length - a.length);
  return candidates[0] ?? null;
}

/** One target per file:line for real errors; warnings and unresolved frames are ignored. */
export function consoleTargets(
  errors: ConsoleErrorLike[],
  files: ProjectFileLike[],
  limit = 2
): ConsoleTarget[] {
  const targets: ConsoleTarget[] = [];
  const seen = new Set<string>();

  for (const event of errors) {
    if (event.level !== "error") continue;
    const message = (event.message ?? "").replace(/\s+/g, " ").trim();
    if (!message) continue;

    const filePath = resolveSourceFile(event.source, files);
    if (!filePath) continue;

    const line = Number.isFinite(event.line) && event.line > 0 ? Math.floor(event.line) : undefined;
    const selector = `console:${filePath}:${line ?? 0}`;
    if (seen.has(selector)) continue;
    seen.add(selector);

    const where = line ? `${filePath}:${line}` : filePath;
    targets.push({
      label: `Error de consola: ${message.slice(0, 90)} (${where})`,
      selector,
      filePath,
      line,
      kind: "console",
    });
    if (targets.length >= limit) break;
  }

  return targets;
}
