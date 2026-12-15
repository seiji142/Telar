/**
 * Where the CSS rule that controls an overflowing element actually lives.
 *
 * `findLayoutRoot` guesses by searching stylesheets for the selector text. The
 * browser already knows which rules matched the element: CDP exposes them with
 * their stylesheet and line, so the origin of an overflow can be the rule that
 * matched instead of the first line that looks like it. Only a rule whose
 * stylesheet resolves to one of the audited project's files counts; a compiled
 * chunk (`/_next/static/...`) names no source and is ignored.
 */

import { resolveSourceFile } from "./console-targets.ts";

export interface MatchedCssRule {
  selectorText: string;
  /** Lower-case CSS property names declared by the rule. */
  properties: string[];
  styleSheetId?: string;
  /** 0-based line in the stylesheet, as CDP reports the rule range. */
  startLine?: number;
}

export interface CssRuleOrigin {
  filePath: string;
  /** 1-based line in the project file. */
  line: number;
  snippet: string;
}

/** Properties that can make a box wider than its container. */
const LAYOUT_PROPERTIES = new Set([
  "width",
  "min-width",
  "max-width",
  "flex",
  "flex-basis",
  "flex-direction",
  "flex-wrap",
  "display",
  "grid-template-columns",
  "grid-template-rows",
  "position",
  "left",
  "right",
  "margin",
  "margin-left",
  "margin-right",
  "padding",
  "padding-left",
  "padding-right",
  "white-space",
  "font-size",
  "box-sizing",
  "overflow",
  "overflow-x",
  "transform",
  "inset",
]);

function declaresLayout(rule: MatchedCssRule): boolean {
  return rule.properties.some((property) => LAYOUT_PROPERTIES.has(property));
}

/**
 * Rough specificity of a selector: a class/id/attribute rule beats a bare tag
 * rule, and a universal rule (`* { box-sizing: … }`) is the weakest of all.
 * Without this a reset rule matched every element and won because it declares
 * a layout property.
 */
function specificity(selectorText: string): number {
  let best = 0;
  for (const part of selectorText.split(",")) {
    const trimmed = part.trim();
    if (!trimmed || trimmed === "*") continue;
    let score = 0;
    if (/#[\w-]+/.test(trimmed)) score += 3;
    if (/\.[\w-]+|\[[^\]]+\]/.test(trimmed)) score += 2;
    if (/^[a-z][\w-]*/i.test(trimmed) || /\s[a-z][\w-]*/i.test(trimmed)) score += 1;
    best = Math.max(best, score);
  }
  return best;
}

function originOf(
  rule: MatchedCssRule,
  sheets: Record<string, string>,
  files: Array<{ filePath: string; content: string }>
): CssRuleOrigin | null {
  if (!rule.styleSheetId) return null;
  const url = sheets[rule.styleSheetId];
  if (!url) return null;
  const filePath = resolveSourceFile(url, files);
  if (!filePath) return null;

  const file = files.find((candidate) => candidate.filePath.replace(/\\/g, "/") === filePath);
  if (!file) return null;
  const lines = file.content.split("\n");
  const reported = typeof rule.startLine === "number" && rule.startLine >= 0 ? rule.startLine + 1 : 1;
  const line = Math.min(Math.max(reported, 1), lines.length);
  const snippet = (lines[line - 1] ?? "").trim() || rule.selectorText.trim();
  return { filePath, line, snippet };
}

/**
 * Picks the matched rule that explains the overflow: a rule declaring a layout
 * property first, the most specific selector before the rest, then any other
 * resolvable rule. Rules whose stylesheet is a compiled chunk or inline
 * `<style>` are skipped, never guessed.
 */
export function pickCssOrigin(
  rules: MatchedCssRule[],
  sheets: Record<string, string>,
  files: Array<{ filePath: string; content: string }>
): CssRuleOrigin | null {
  const ranked = rules
    .map((rule, index) => ({
      rule,
      index,
      layout: declaresLayout(rule) ? 1 : 0,
      weight: specificity(rule.selectorText),
    }))
    .sort((a, b) => b.layout - a.layout || b.weight - a.weight || a.index - b.index);

  for (const { rule } of ranked) {
    const origin = originOf(rule, sheets, files);
    if (origin) return origin;
  }
  return null;
}
