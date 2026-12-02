/**
 * Static hover ranking. Same files, same order. Ties break by document order,
 * never by sampling. No browser and no model.
 */

export type HoverSource = "css-hover" | "source-hover";

export interface HoverCandidate {
  selector: string;
  source: HoverSource;
  /** Stable document order, starting at 0. */
  order: number;
}

export interface RankedHovers {
  candidates: HoverCandidate[];
  total: number;
}

export interface SourceFile {
  filePath: string;
  language: string;
  content: string;
}

const HOVER_LIMIT = 3;

function isSpecificSubject(subject: string): boolean {
  return /[.#\[]/.test(subject);
}

/** The element that receives `:hover`, not the descendant the rule reveals. */
export function hoverSubject(selectorPart: string): string | null {
  const hoverAt = selectorPart.toLowerCase().indexOf(":hover");
  if (hoverAt < 0) return null;
  const before = selectorPart.slice(0, hoverAt).trim();
  const subject = before.split(/[\s>+~]+/).filter(Boolean).pop() ?? "";
  if (!subject || !isSpecificSubject(subject)) return null;
  return subject;
}

function rankCssHovers(content: string, startOrder: number): HoverCandidate[] {
  const found: HoverCandidate[] = [];
  const seen = new Set<string>();
  const rules = content.matchAll(/([^{}]+)\{/g);
  for (const match of rules) {
    const selector = match[1] ?? "";
    if (!/:hover/i.test(selector)) continue;
    for (const part of selector.split(",")) {
      const subject = hoverSubject(part);
      if (!subject || seen.has(subject)) continue;
      seen.add(subject);
      found.push({ selector: subject, source: "css-hover", order: startOrder + found.length });
    }
  }
  return found;
}

function attr(tag: string, name: string): string | null {
  return tag.match(new RegExp(`${name}=["']([^"']*)["']`, "i"))?.[1] ?? null;
}

function selectorForTag(tag: string): string | null {
  const testId = attr(tag, "data-testid");
  if (testId) return `[data-testid="${testId}"]`;
  const id = attr(tag, "id");
  if (id) return `#${id}`;
  const className = attr(tag, "class") ?? attr(tag, "className");
  const stable = (className ?? "")
    .split(/\s+/)
    .find((name) => name && !name.includes("hover:") && !name.includes(":"));
  if (stable) return `.${stable.replace(/[.#:[\]\\]/g, "")}`;
  return null;
}

function rankSourceHovers(content: string, startOrder: number): HoverCandidate[] {
  const found: HoverCandidate[] = [];
  const seen = new Set<string>();
  const tags = content.matchAll(/<([a-zA-Z][\w:-]*)\b[^>]*>/g);
  for (const match of tags) {
    const tag = match[0] ?? "";
    const hasHandler = /onMouseEnter|onPointerEnter/.test(tag);
    const hasUtility = /(?:class|className)=["'][^"']*\bhover:/.test(tag);
    if (!hasHandler && !hasUtility) continue;
    const selector = selectorForTag(tag);
    if (!selector || seen.has(selector)) continue;
    seen.add(selector);
    found.push({ selector, source: "source-hover", order: startOrder + found.length });
  }
  return found;
}

export function rankHoverCandidates(files: SourceFile[]): RankedHovers {
  const ordered = [...files].sort((a, b) => a.filePath.localeCompare(b.filePath));
  const candidates: HoverCandidate[] = [];
  const seen = new Set<string>();
  for (const file of ordered) {
    const language = file.language.toLowerCase();
    const batch =
      language === "css" || language === "scss" || file.filePath.endsWith(".css") || file.filePath.endsWith(".scss")
        ? rankCssHovers(file.content, candidates.length)
        : rankSourceHovers(file.content, candidates.length);
    for (const candidate of batch) {
      if (seen.has(candidate.selector)) continue;
      seen.add(candidate.selector);
      candidates.push({ ...candidate, order: candidates.length });
    }
  }
  return { candidates, total: candidates.length };
}

export function selectHoverCandidates(ranked: RankedHovers, limit = HOVER_LIMIT): HoverCandidate[] {
  return [...ranked.candidates].sort((a, b) => a.order - b.order).slice(0, limit);
}

export function hoverBudgetLabel(selected: number, total: number): string | null {
  if (total <= selected) return null;
  return `${selected} de ${total}`;
}
