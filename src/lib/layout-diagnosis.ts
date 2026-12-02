/**
 * Maps an overflowing element back to the source rule that controls its layout.
 *
 * The previous lookup required a fixed `width: Npx` declaration. A flex header
 * can overflow because it does not wrap or shrink, so every such overflow ended
 * with `rootFile: null`. The selector rule itself is the useful anchor.
 */
export interface LayoutFile {
  filePath: string;
  language: string;
  content: string;
}

export interface LayoutOffender {
  selector: string;
  tag: string;
}

export interface LayoutRoot {
  filePath: string;
  line: number;
  snippet: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function selectorMatches(ruleSelector: string, needle: string): boolean {
  const escaped = escapeRegExp(needle);
  const boundary = new RegExp(`(^|[\\s>+~,])${escaped}(?=$|[\\s{.:#\\[>+~])`);
  return ruleSelector
    .split(",")
    .map((part) => part.trim())
    .some((part) => part === needle || boundary.test(part));
}

function firstMeaningfulLine(lines: string[]): { line: number; snippet: string } | null {
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("/*") || trimmed.startsWith("*") || trimmed.startsWith("//")) continue;
    return { line: index + 1, snippet: trimmed };
  }
  return null;
}

export function findLayoutRoot(files: LayoutFile[], offender: LayoutOffender | null): LayoutRoot | null {
  if (!offender) return null;

  const needle = offender.selector.startsWith(".") || offender.selector.startsWith("#") || offender.selector.startsWith("[")
    ? offender.selector
    : offender.tag;
  // An empty needle matches the first rule in any stylesheet: better no root
  // than a rule that has nothing to do with the overflow.
  if (!needle) return null;

  // A matching CSS selector is stronger evidence than an unrelated fixed width.
  for (const file of files) {
    if (file.language !== "css" && file.language !== "scss") continue;
    const lines = file.content.split("\n");
    for (const [index, line] of lines.entries()) {
      const selector = line.split("{")[0]?.trim();
      if (!selector || !line.includes("{") || selector.startsWith("@")) continue;
      if (selectorMatches(selector, needle)) {
        return { filePath: file.filePath, line: index + 1, snippet: line.trim() };
      }
    }
  }

  // Inline styles and plain HTML have no stylesheet rule to match. A generic
  // tag repeated across the document is ambiguous, so it must not pick line 1.
  const specificSelector = needle.startsWith(".") || needle.startsWith("#") || needle.startsWith("[");
  for (const file of files) {
    if (!["html", "tsx", "jsx", "vue", "svelte"].includes(file.language)) continue;
    const lines = file.content.split("\n");
    const tagPattern = new RegExp(`<${escapeRegExp(offender.tag)}(?=[\\s>/])`, "i");
    const matches = lines
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => tagPattern.test(line) || (specificSelector && line.includes(needle)));
    if (matches.length === 1 || (specificSelector && matches.length > 0)) {
      const match = matches[0];
      return { filePath: file.filePath, line: match.index + 1, snippet: match.line.trim() };
    }
  }

  // Better a concrete stylesheet the repair agent can read than a null root.
  for (const file of files) {
    if (file.language !== "css" && file.language !== "scss") continue;
    const first = firstMeaningfulLine(file.content.split("\n"));
    if (first) return { filePath: file.filePath, ...first };
  }

  return null;
}
