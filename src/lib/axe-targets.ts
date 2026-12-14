/**
 * Turns axe-core violations into repair targets.
 *
 * A flow that keeps warning only because of an axe rule had no target at all:
 * the panel said "nothing to repair" over a flow in warning, and the agent
 * could not close it. The violation already carries the rule, the element's
 * selector and the fix summary; what it lacks is where that element lives in
 * the source.
 *
 * The mapper extracts one stable selector per element, and it is not always the
 * one axe reports (`#list` in the DOM, `[data-testid="list"]` in the source).
 * So the file is resolved by the attribute value the selector pins — `#list`,
 * `[id="list"]` and `[data-testid="list"]` all name the same element — and only
 * when exactly one file claims it. Guessing a file is worse than none: a patch
 * that lands in the wrong place is the failure this project spent a whole audit
 * removing.
 */

export interface AxeViolationLike {
  ruleId: string;
  selector: string;
  description?: string;
  impact?: string;
  failureSummary?: string;
  viewport?: string;
}

export interface FileSelectors {
  filePath: string;
  selectors: Array<{ selector: string; line: number }>;
  /** Optional source text: a class selector is not in the mapper's index, so it is searched as text. */
  content?: string;
}

/** Shapes project files (with their extracted selectors) for the resolver. */
export function fileSelectors(
  files: Array<{
    filePath: string;
    extractedSelectors?: Array<{ selector: string; line: number }>;
    content?: string;
  }>
): FileSelectors[] {
  return files.map((file) => ({
    filePath: file.filePath,
    selectors: (file.extractedSelectors ?? []).map((selector) => ({
      selector: selector.selector,
      line: selector.line,
    })),
    content: file.content,
  }));
}

export interface AxeTarget {
  label: string;
  selector: string;
  filePath?: string;
  line?: number;
  kind: "a11y";
  ruleId: string;
  impact?: string;
  fix?: string;
}

/** `#list`, `[id="list"]`, `[data-testid="list"]` -> `list`. */export function selectorValue(selector: string): string | null {
  const id = selector.trim().match(/^#([A-Za-z0-9_-]+)$/);
  if (id) return id[1];
  const attribute = selector.trim().match(/^\[(?:id|data-testid)\s*=\s*["']?([A-Za-z0-9_-]+)["']?\]$/);
  if (attribute) return attribute[1];
  return null;
}

function resolveFile(selector: string, files: FileSelectors[]): { filePath: string; line: number } | null {
  const exact = files.flatMap((file) =>
    file.selectors
      .filter((candidate) => candidate.selector === selector)
      .map((candidate) => ({ filePath: file.filePath, line: candidate.line }))
  );
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;

  const value = selectorValue(selector);
  if (value) {
    const byValue = files.flatMap((file) =>
      file.selectors
        .filter((candidate) => selectorValue(candidate.selector) === value)
        .map((candidate) => ({ filePath: file.filePath, line: candidate.line }))
    );
    if (byValue.length === 1) return byValue[0];
    if (byValue.length > 1) return null;
  }

  // A class selector (`.price`, or a descendant chain ending in one) is not in
  // the mapper's extracted index — it lives in CSS or in a className. Searching
  // the source text resolves it when exactly one file contains the token; the
  // CSS rule that sets a color is found this way, which is what `color-contrast`
  // needs to become repairable.
  for (const needle of searchNeedles(selector)) {
    const hits: Array<{ filePath: string; line: number }> = [];
    for (const file of files) {
      if (!file.content) continue;
      const lines = file.content.split("\n");
      const index = lines.findIndex((line) => line.includes(needle));
      if (index >= 0) hits.push({ filePath: file.filePath, line: index + 1 });
    }
    if (hits.length === 0) continue;
    // A class appears both in the rule and in the markup that uses it; the
    // stylesheet is where its color is decided, so it wins when it is unique.
    const stylesheets = hits.filter((hit) => isStylesheet(hit.filePath));
    if (stylesheets.length === 1) return stylesheets[0];
    if (stylesheets.length > 1) return null;
    return hits.length === 1 ? hits[0] : null;
  }

  return null;
}

function isStylesheet(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return lower.endsWith(".css") || lower.endsWith(".scss") || lower.endsWith(".sass") || lower.endsWith(".less");
}

/**
 * Literal text to look for, most specific first: the CSS rule (`.price`), then
 * the same token as an attribute value (`class="price"`, `id="list"`).
 */
function searchNeedles(selector: string): string[] {
  const tokens = selector.match(/[.#][A-Za-z_][A-Za-z0-9_-]*/g) ?? [];
  const needles: string[] = [];
  for (const token of [...new Set(tokens)].reverse()) {
    const value = token.slice(1);
    needles.push(token, `"${value}"`, `'${value}'`);
  }
  return needles;
}

/**
 * One target per rule+element: desktop and mobile report the same defect, and
 * the fix is one rule in one file.
 */
export function axeTargets(violations: AxeViolationLike[], files: FileSelectors[]): AxeTarget[] {
  const seen = new Set<string>();
  const targets: AxeTarget[] = [];

  for (const violation of violations) {
    const key = `${violation.ruleId}:${violation.selector}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const where = resolveFile(violation.selector, files);
    const summary = (violation.description ?? violation.ruleId).slice(0, 120);
    targets.push({
      label: `axe ${violation.ruleId}: ${summary} (${violation.selector})`,
      selector: violation.selector,
      filePath: where?.filePath,
      line: where?.line,
      kind: "a11y",
      ruleId: violation.ruleId,
      impact: violation.impact,
      fix: violation.failureSummary,
    });
  }

  return targets;
}
