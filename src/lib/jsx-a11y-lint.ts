/**
 * Static accessibility check over the audited project's JSX/TSX sources.
 *
 * axe-core needs a browser and looks at the rendered page; some defects are
 * already visible in the source (`<img>` without alt, an anchor with a `#`
 * href). `eslint-plugin-jsx-a11y`'s recommended rules catch those with zero
 * tokens, so the mapper and the verifier attach them as findings with their
 * file and line, and the repairer gets them as targets.
 *
 * Linting runs in-process with a fixed flat config: no project ESLint config
 * is read or required, and only JSX/TSX files the flow already involves are
 * looked at (bounded), with results cached by content hash.
 */

import { Linter } from "eslint";
import jsxA11y from "eslint-plugin-jsx-a11y";
import tsParser from "@typescript-eslint/parser";
import { contentHash } from "./selector-index.ts";

export interface StaticA11yFinding {
  ruleId: string;
  message: string;
  line: number;
  column: number;
  filePath: string;
}

export interface SourceFileLike {
  filePath: string;
  content: string;
}

const JSX_EXTENSION = /\.(tsx|jsx)$/i;

let cachedLinter: Linter | null = null;

function lintConfig() {
  return [
    {
      files: ["**/*.{jsx,tsx}"],
      plugins: { "jsx-a11y": jsxA11y },
      languageOptions: {
        parser: tsParser,
        parserOptions: { ecmaFeatures: { jsx: true }, sourceType: "module" as const },
      },
      rules: jsxA11y.flatConfigs.recommended.rules,
    },
  ];
}

function linter(): Linter {
  if (!cachedLinter) {
    cachedLinter = new Linter({ configType: "flat" });
  }
  return cachedLinter;
}

const findingsCache = new Map<string, StaticA11yFinding[]>();
const MAX_CACHED = 300;

/** Lints one file's content. Returns [] on non-JSX files or parse errors. */
export function lintJsxFile(filePath: string, content: string): StaticA11yFinding[] {
  if (!JSX_EXTENSION.test(filePath)) return [];
  const key = `${filePath}:${contentHash(content)}`;
  const cached = findingsCache.get(key);
  if (cached) return cached.map((finding) => ({ ...finding }));

  let findings: StaticA11yFinding[] = [];
  try {
    const messages = linter().verify(content, lintConfig(), filePath);
    findings = messages
      .filter((message) => typeof message.ruleId === "string" && message.ruleId.startsWith("jsx-a11y/"))
      .map((message) => ({
        ruleId: message.ruleId as string,
        message: (message.message ?? "").replace(/\s+/g, " ").trim().slice(0, 240),
        line: Math.max(1, message.line ?? 1),
        column: Math.max(1, message.column ?? 1),
        filePath,
      }));
  } catch {
    // A file the parser cannot read is not a finding: it must not sink the map.
    findings = [];
  }

  if (findingsCache.size >= MAX_CACHED) findingsCache.clear();
  findingsCache.set(key, findings);
  return findings.map((finding) => ({ ...finding }));
}

/**
 * Lints the JSX/TSX sources of a flow (or every source when no list is given),
 * bounded to `limit` files. Findings come back in file/line order.
 */
export function lintProjectFiles(
  files: SourceFileLike[],
  involved?: string[],
  limit = 12
): StaticA11yFinding[] {
  const wanted = involved && involved.length > 0 ? new Set(involved.map((path) => path.replace(/\\/g, "/"))) : null;
  const selected = files
    .filter((file) => JSX_EXTENSION.test(file.filePath))
    .filter((file) => !wanted || wanted.has(file.filePath.replace(/\\/g, "/")))
    .slice(0, limit);

  return selected
    .flatMap((file) => lintJsxFile(file.filePath.replace(/\\/g, "/"), file.content))
    .sort((a, b) => a.filePath.localeCompare(b.filePath) || a.line - b.line || a.column - b.column);
}

/** Test hook: forget cached lint results. */
export function clearStaticA11yCache(): void {
  findingsCache.clear();
}
