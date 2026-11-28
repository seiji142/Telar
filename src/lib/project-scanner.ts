import { readdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** Directories that never contain application source worth mapping. */
const IGNORED_DIRECTORIES = new Set([
  "node_modules",
  ".git",
  ".next",
  ".turbo",
  ".vercel",
  ".cache",
  ".pgdata",
  ".idea",
  ".vscode",
  "dist",
  "build",
  "out",
  "coverage",
  "tmp",
  "temp",
  "test-results",
  "playwright-report",
]);

/** File extensions we can read as text and extract selectors from. */
const SOURCE_EXTENSIONS = new Set([
  ".tsx",
  ".ts",
  ".jsx",
  ".js",
  ".vue",
  ".svelte",
  ".html",
  ".css",
  ".scss",
]);

const MAX_FILE_BYTES = 256 * 1024;
const MAX_FILES = 300;
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;
const MAX_DEPTH = 12;

const ROUTE_FILE = /(^|\/)(page|index)\.(tsx|ts|jsx|js|vue|svelte|html)$/;

export interface ScannedFile {
  /** Path relative to the project root, always with POSIX separators. */
  filePath: string;
  language: string;
  route: string;
  content: string;
  bytes: number;
  /** True when the file itself defines a route (page.tsx, index.tsx, ...). */
  isRouteFile: boolean;
}

export interface ScanResult {
  rootPath: string;
  files: ScannedFile[];
  skippedFiles: number;
  truncated: boolean;
  totalBytes: number;
  routes: string[];
}

export class ScanError extends Error {}

/** Expands a leading `~` and resolves the path to an absolute one. */
export function resolveProjectRoot(input: string): string {
  const trimmed = input.trim();
  const expanded =
    trimmed === "~" || trimmed.startsWith("~/") || trimmed.startsWith("~\\")
      ? path.join(os.homedir(), trimmed.slice(1))
      : trimmed;
  return path.resolve(expanded);
}

export function languageFor(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".css" || ext === ".scss") return "css";
  if (ext === ".html") return "html";
  if (ext === ".vue") return "vue";
  if (ext === ".svelte") return "svelte";
  if (ext === ".ts" || ext === ".tsx") return "ts";
  return "js";
}

function stripRouteGroups(segments: string[]): string[] {
  return segments.filter((segment) => !/^\(.*\)$/.test(segment));
}

/**
 * Derives the public route a file belongs to. Route files map to their own
 * segment (`src/app/login/page.tsx` -> `/login`); everything else inherits the
 * closest route defined above it, or `/` when there is none.
 */
function deriveOwnRoute(relativePath: string): string | null {
  const posixPath = relativePath.split(path.sep).join("/");

  const appMatch = posixPath.match(/(?:^|\/)(?:src\/)?app\/(.+)$/);
  if (appMatch) {
    const segments = appMatch[1].split("/").filter(Boolean);
    const directories = stripRouteGroups(segments.slice(0, -1));
    return directories.length === 0 ? "/" : `/${directories.join("/")}`;
  }

  const pagesMatch = posixPath.match(/(?:^|\/)(?:src\/)?pages\/(.+)$/);
  if (pagesMatch) {
    const withoutExtension = pagesMatch[1].replace(/\.[a-z]+$/i, "");
    const segments = stripRouteGroups(withoutExtension.split("/").filter(Boolean));
    if (segments.length === 0) return "/";
    if (segments[segments.length - 1] === "index") segments.pop();
    return segments.length === 0 ? "/" : `/${segments.join("/")}`;
  }

  return null;
}

function isRouteFile(relativePath: string): boolean {
  return ROUTE_FILE.test(relativePath.split(path.sep).join("/"));
}

/** Walks the tree collecting candidate source files. */
async function collectFiles(
  rootPath: string
): Promise<{ relativePaths: string[]; skippedFiles: number; truncated: boolean }> {
  const relativePaths: string[] = [];
  let skippedFiles = 0;
  let truncated = false;

  async function walk(absoluteDir: string, depth: number): Promise<void> {
    if (truncated) return;

    let entries;
    try {
      entries = await readdir(absoluteDir, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (truncated) return;

      const absolutePath = path.join(absoluteDir, entry.name);
      const relativePath = path.relative(rootPath, absolutePath);

      if (entry.isSymbolicLink()) {
        skippedFiles += 1;
        continue;
      }

      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORIES.has(entry.name) || depth >= MAX_DEPTH) {
          skippedFiles += 1;
          continue;
        }
        await walk(absolutePath, depth + 1);
        continue;
      }

      if (!entry.isFile()) continue;

      const extension = path.extname(entry.name).toLowerCase();
      if (!SOURCE_EXTENSIONS.has(extension) || entry.name.includes(".min.") || entry.name.endsWith(".d.ts")) {
        skippedFiles += 1;
        continue;
      }

      if (relativePaths.length >= MAX_FILES) {
        truncated = true;
        return;
      }

      relativePaths.push(relativePath);
    }
  }

  await walk(rootPath, 0);
  return { relativePaths, skippedFiles, truncated };
}

/**
 * Reads a project directory and returns the source files that can be mapped,
 * together with the route each one belongs to. Pure filesystem access: no AI,
 * no network, no browser.
 */
export async function scanProject(rootPathInput: string): Promise<ScanResult> {
  const rootPath = resolveProjectRoot(rootPathInput);

  let rootEntries;
  try {
    rootEntries = await readdir(rootPath, { withFileTypes: true });
  } catch {
    throw new ScanError(`La ruta no existe o no se puede leer: ${rootPath}`);
  }
  if (rootEntries.length === 0) {
    throw new ScanError(`La carpeta está vacía: ${rootPath}`);
  }

  const { relativePaths, skippedFiles, truncated } = await collectFiles(rootPath);

  const routeFiles = new Set(
    relativePaths.filter(isRouteFile).map((relativePath) => deriveOwnRoute(relativePath) ?? "/")
  );

  const files: ScannedFile[] = [];
  let totalBytes = 0;
  let skippedBySize = 0;

  for (const relativePath of relativePaths) {
    let content: string;
    try {
      content = await readFile(path.join(rootPath, relativePath), "utf8");
    } catch {
      skippedBySize += 1;
      continue;
    }

    const bytes = Buffer.byteLength(content, "utf8");
    if (bytes > MAX_FILE_BYTES || totalBytes + bytes > MAX_TOTAL_BYTES) {
      skippedBySize += 1;
      continue;
    }

    const ownRoute = deriveOwnRoute(relativePath);
    const posixPath = relativePath.split(path.sep).join("/");
    const extension = path.extname(relativePath).toLowerCase();
    const stylesheetRoute =
      extension === ".css" || extension === ".scss"
        ? matchRouteByName(posixPath, routeFiles)
        : null;

    files.push({
      filePath: posixPath,
      language: languageFor(relativePath),
      route: ownRoute ?? stylesheetRoute ?? inheritRoute(posixPath, routeFiles),
      content,
      bytes,
      isRouteFile: isRouteFile(relativePath),
    });

    totalBytes += bytes;
  }

  if (files.length === 0) {
    throw new ScanError(
      `No se encontraron archivos de código en ${rootPath}. Se buscan ${[...SOURCE_EXTENSIONS].join(", ")} fuera de node_modules, .git y carpetas de build.`
    );
  }

  return {
    rootPath,
    files,
    skippedFiles: skippedFiles + skippedBySize,
    truncated,
    totalBytes,
    routes: [...routeFiles].sort(),
  };
}

/**
 * Components and styles inherit the route of the closest page above them so
 * they can be attached to the flow that exercises them.
 */
function inheritRoute(posixPath: string, routeFiles: Set<string>): string {
  const segments = posixPath.split("/");
  for (let index = segments.length - 1; index > 0; index -= 1) {
    const candidate = deriveOwnRoute(segments.slice(0, index).join("/") + "/page.tsx");
    if (candidate && routeFiles.has(candidate)) return candidate;
  }
  return "/";
}

/** Extensions tried when an import specifier does not name a file exactly. */
const RESOLVE_EXTENSIONS = [".tsx", ".ts", ".jsx", ".js", ".vue", ".svelte", ".css", ".scss"];

/** How deep we follow imports from a route's entry file. */
const MAX_IMPORT_DEPTH = 3;
/** Upper bound on files attached to a single route. */
const MAX_INVOLVED_FILES = 20;

/** Import specifiers a source file pulls in (`from "x"`, `import "x"`, `require("x")`). */
export function extractImportSpecifiers(content: string): string[] {
  const specifiers = new Set<string>();
  const patterns = [
    /(?:from|require)\s*\(?\s*["']([^"']+)["']/g,
    /import\s+["']([^"']+)["']/g,
  ];
  for (const pattern of patterns) {
    for (const match of content.matchAll(pattern)) {
      if (match[1]) specifiers.add(match[1]);
    }
  }
  return [...specifiers];
}

/**
 * Resolves one import specifier to a scanned file. Handles relative paths,
 * the `@/` alias used by Next.js and Vite, and extensionless specifiers.
 */
export function resolveImportPath(
  importerPath: string,
  specifier: string,
  knownFiles: Set<string>
): string | null {
  let base: string | null = null;

  if (specifier.startsWith(".")) {
    base = path.posix.normalize(path.posix.join(path.posix.dirname(importerPath), specifier));
  } else if (specifier.startsWith("@/") || specifier.startsWith("~/")) {
    base = `src/${specifier.slice(2)}`;
  } else if (!specifier.includes(":")) {
    // Bare specifier: could still be a path from the project root.
    base = specifier;
  }

  if (!base) return null;
  // Never leave the project root.
  if (base.startsWith("../") || base === "..") return null;

  if (knownFiles.has(base)) return base;
  for (const extension of RESOLVE_EXTENSIONS) {
    if (knownFiles.has(base + extension)) return base + extension;
  }
  for (const extension of RESOLVE_EXTENSIONS) {
    const candidate = `${base}/index${extension}`;
    if (knownFiles.has(candidate)) return candidate;
  }
  return null;
}

/**
 * Files a plain HTML page loads through `<link href>` and `<script src>`.
 *
 * These are not JavaScript imports, so a vanilla app had every stylesheet and
 * script invisible to the route plan: `involvedFiles` stayed at the HTML file
 * alone and the repair agent had no permission to touch the CSS where the
 * defect actually lived.
 */
export function extractHtmlReferences(content: string): string[] {
  const references = new Set<string>();
  const patterns = [
    /<link\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi,
    /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi,
  ];
  for (const pattern of patterns) {
    for (const match of content.matchAll(pattern)) {
      const reference = match[1]?.trim();
      if (reference && !isExternalReference(reference)) references.add(reference);
    }
  }
  return [...references];
}

/** An absolute URL, a protocol-relative URL, a data URI or an in-page anchor. */
function isExternalReference(reference: string): boolean {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(reference);
}

/**
 * Resolves an HTML `href`/`src` against the HTML file's own directory, which is
 * how the browser resolves it. Returns null when the target is external or is
 * not part of the project.
 */
export function resolveHtmlReference(
  htmlPath: string,
  reference: string,
  knownFiles: Set<string>
): string | null {
  if (isExternalReference(reference)) return null;

  const withoutQuery = reference.split("#")[0]?.split("?")[0]?.trim();
  if (!withoutQuery) return null;

  const directory = path.posix.dirname(htmlPath);
  const candidates: string[] = [];

  if (withoutQuery.startsWith(".")) {
    candidates.push(path.posix.normalize(path.posix.join(directory, withoutQuery)));
  } else if (withoutQuery.startsWith("/")) {
    candidates.push(withoutQuery.slice(1));
  } else {
    // Relative to the HTML file first; a root-relative fallback matches how
    // people actually write a single-page app.
    candidates.push(path.posix.normalize(path.posix.join(directory, withoutQuery)), withoutQuery);
  }

  for (const candidate of candidates) {
    if (candidate.startsWith("..")) continue;
    if (knownFiles.has(candidate)) return candidate;
  }
  return null;
}

/**
 * Walks the imports of `entryPath` and returns every project file it reaches.
 * This is what attaches `components/CouponBox.tsx` to the `/checkout` flow
 * instead of a guessed route: the route file is the one that imports it.
 */
export function collectImportedFiles(
  entryPath: string,
  files: ScannedFile[],
  maxDepth = MAX_IMPORT_DEPTH
): string[] {
  const byPath = new Map(files.map((file) => [file.filePath, file]));
  const knownFiles = new Set(byPath.keys());
  const seen = new Set<string>();
  const queue: Array<{ filePath: string; depth: number }> = [{ filePath: entryPath, depth: 0 }];

  while (queue.length > 0 && seen.size < MAX_INVOLVED_FILES) {
    const current = queue.shift();
    if (!current) break;
    const { filePath, depth } = current;
    if (seen.has(filePath) || depth > maxDepth) continue;
    seen.add(filePath);

    const file = byPath.get(filePath);
    if (!file) continue;
    // A stylesheet loads nothing; an HTML page loads its own links and scripts.
    if (file.language === "css") continue;

    if (file.language === "html") {
      for (const reference of extractHtmlReferences(file.content)) {
        const resolved = resolveHtmlReference(filePath, reference, knownFiles);
        if (resolved && !seen.has(resolved)) {
          queue.push({ filePath: resolved, depth: depth + 1 });
        }
      }
      continue;
    }

    for (const specifier of extractImportSpecifiers(file.content)) {
      const resolved = resolveImportPath(filePath, specifier, knownFiles);
      if (resolved && !seen.has(resolved)) {
        queue.push({ filePath: resolved, depth: depth + 1 });
      }
    }
  }

  seen.delete(entryPath);
  return [...seen];
}

/**
 * Layouts that wrap a route, from the app root down to the route's own folder.
 * In the App Router every screen renders through them, so their imports (a
 * global stylesheet, for instance) belong to the route too.
 */
function ancestorLayouts(entryPath: string, files: ScannedFile[]): string[] {
  const entryDir = path.posix.dirname(entryPath);
  return files
    .filter((file) => /(^|\/)layout\.(tsx|ts|jsx|js)$/.test(file.filePath))
    .filter((file) => {
      const layoutDir = path.posix.dirname(file.filePath);
      return layoutDir === entryDir || entryDir.startsWith(`${layoutDir}/`);
    })
    .map((file) => file.filePath)
    .sort();
}

/**
 * Assigns each detected route the files it actually loads: the page, whatever
 * it imports, the layouts around it and their imports.
 *
 * A stylesheet nobody imports is deliberately not attached. Matching by file
 * name used to pull in dead code (`checkout.css` next to `/checkout`) and the
 * repair agent would patch it, watch the real browser disagree, and burn a
 * turn learning that the file was never loaded.
 */
export function planRouteInvolvement(files: ScannedFile[]): Map<string, string[]> {
  const plan = new Map<string, string[]>();

  const routeEntries = files
    .filter((file) => file.isRouteFile)
    .slice()
    .sort((a, b) => a.filePath.localeCompare(b.filePath));

  for (const entry of routeEntries) {
    const layouts = ancestorLayouts(entry.filePath, files);
    const involved = [
      entry.filePath,
      ...collectImportedFiles(entry.filePath, files),
      ...layouts,
      ...layouts.flatMap((layout) => collectImportedFiles(layout, files)),
    ]
      .filter((filePath, index, list) => list.indexOf(filePath) === index)
      .slice(0, MAX_INVOLVED_FILES);

    const existing = plan.get(entry.route);
    plan.set(
      entry.route,
      existing
        ? [...new Set([...existing, ...involved])].slice(0, MAX_INVOLVED_FILES)
        : involved
    );
  }

  return plan;
}

/**
 * `checkout.css` next to a `/checkout` route belongs to that route. Matching a
 * stylesheet to a route by name is a heuristic, but a useful one: it is what
 * lets a mobile-overflow rule in a stylesheet be attached to the screen it
 * actually breaks.
 */
function matchRouteByName(posixPath: string, routeFiles: Set<string>): string | null {
  const baseName = path.basename(posixPath).replace(/\.[^.]+$/, "").toLowerCase();
  if (!baseName) return null;
  for (const route of routeFiles) {
    const lastSegment = route.split("/").filter(Boolean).pop()?.toLowerCase();
    if (lastSegment === baseName) return route;
  }
  return null;
}
