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
}

/** Shapes project files (with their extracted selectors) for the resolver. */
export function fileSelectors(
  files: Array<{ filePath: string; extractedSelectors?: Array<{ selector: string; line: number }> }>
): FileSelectors[] {
  return files.map((file) => ({
    filePath: file.filePath,
    selectors: (file.extractedSelectors ?? []).map((selector) => ({
      selector: selector.selector,
      line: selector.line,
    })),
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
  if (!value) return null;
  const byValue = files.flatMap((file) =>
    file.selectors
      .filter((candidate) => selectorValue(candidate.selector) === value)
      .map((candidate) => ({ filePath: file.filePath, line: candidate.line }))
  );
  return byValue.length === 1 ? byValue[0] : null;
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
