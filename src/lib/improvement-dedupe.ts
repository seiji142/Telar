import type { ImprovementSuggestionRecord, QaFlowRecord } from "../db/schema.ts";
import { flowGotoUrl } from "./route-url.ts";

/**
 * Stable keys for measured findings. No schema column: the canonical signal is
 * stored in `sourceSignal` and the target URL in `route` for URL projects, and
 * both are derived back from those existing columns.
 */
export function axeFindingKey(url: string, ruleId: string, selector: string): string {
  return `axe:${ruleId}:${selector}@${url}`;
}

export function mobileFindingKey(url: string, checkId: string): string {
  return `mobile:${checkId}@${url}`;
}

export function signalFindingKey(url: string, sourceSignal: string): string {
  return `signal:${sourceSignal.trim()}@${url}`;
}

/** Short deterministic hash for messages that share source and line. */
export function shortMessageHash(message: string): string {
  const normalized = message.trim().replace(/\s+/g, " ").toLowerCase();
  let hash = 2166136261;
  for (let index = 0; index < normalized.length; index += 1) {
    hash ^= normalized.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

type SuggestionKeyInput = Pick<ImprovementSuggestionRecord, "route" | "sourceSignal">;

type ParsedAnchor =
  | { kind: "axe"; ruleId: string; selector: string | null; wildcard: boolean }
  | { kind: "mobile"; checkId: string }
  | { kind: "signal"; sourceSignal: string };

function targetUrlsFor(
  suggestion: SuggestionKeyInput,
  flows: QaFlowRecord[]
): string[] {
  const route = suggestion.route?.trim() ?? "";
  if (/^https?:\/\//i.test(route)) return [route];
  if (!route) return [];
  const matched = [
    ...new Set(
      flows
        .filter((flow) => flow.route === route)
        .map((flow) => flowGotoUrl(flow.steps) ?? route)
    ),
  ];
  return matched.length > 0 ? matched : [route];
}

function anchorsFromSourceSignal(sourceSignal: string): ParsedAnchor[] {
  const signal = sourceSignal.trim();
  if (!signal) return [];

  if (signal.startsWith("@axe-core/playwright · ")) {
    const rest = signal.slice("@axe-core/playwright · ".length);
    const separator = rest.indexOf(" · ");
    if (separator < 0) {
      return [{ kind: "axe", ruleId: rest.trim(), selector: null, wildcard: true }];
    }
    const ruleId = rest.slice(0, separator).trim();
    const selector = rest.slice(separator + 3).trim();
    return selector
      ? [{ kind: "axe", ruleId, selector, wildcard: false }]
      : [{ kind: "axe", ruleId, selector: null, wildcard: true }];
  }

  if (signal.startsWith("playwright-geometry · ") || signal.startsWith("web-vitals · ")) {
    const separator = signal.indexOf(" · ");
    const rest = signal.slice(separator + 3).trim();
    const checkId = rest.split(/\s+/)[0] ?? "";
    return checkId ? [{ kind: "mobile", checkId }] : [];
  }

  if (
    signal.startsWith("playwright-console · ") ||
    signal.startsWith("playwright-network · ")
  ) {
    return [{ kind: "signal", sourceSignal: signal }];
  }

  const anchors: ParsedAnchor[] = [];
  for (const segmentRaw of signal.split(/\s*;\s*/)) {
    const segment = segmentRaw.trim();
    if (!segment) continue;

    const axePrefix = segment.match(/^axe:([a-z0-9-]+)\s+selector\s+(.+)$/i);
    if (axePrefix) {
      const selector = axePrefix[2]
        .replace(/\s*\((?:desktop|mobile|both)[^)]*\)\s*$/i, "")
        .trim();
      anchors.push({
        kind: "axe",
        ruleId: axePrefix[1].toLowerCase(),
        selector: selector || null,
        wildcard: true,
      });
      continue;
    }

    const mobilePrefix = segment.match(/^mobile:([a-z0-9-]+)/i);
    if (mobilePrefix) {
      anchors.push({ kind: "mobile", checkId: mobilePrefix[1].toLowerCase() });
      continue;
    }

    const axeLegacy = [
      ...segment.matchAll(/([a-z0-9-]+)\s*\(selector\s+([^)]+)\)/gi),
    ];
    for (const match of axeLegacy) {
      anchors.push({
        kind: "axe",
        ruleId: match[1].toLowerCase(),
        selector: match[2].trim(),
        wildcard: false,
      });
    }
    const mobileLegacy = [
      ...segment.matchAll(
        /\b(overflow|target-size|input-font|broken-images|cls|viewport-meta)\b/gi
      ),
    ];
    for (const match of mobileLegacy) {
      anchors.push({ kind: "mobile", checkId: match[1].toLowerCase() });
    }
    if (axeLegacy.length === 0 && mobileLegacy.length === 0) {
      anchors.push({
        kind: "signal",
        sourceSignal: `legacy:${segment.replace(/\s+/g, " ")}`,
      });
    }
  }
  return anchors;
}

function keysForAnchor(anchor: ParsedAnchor, url: string): string[] {
  if (anchor.kind === "axe") {
    const keys: string[] = [];
    if (anchor.selector) keys.push(axeFindingKey(url, anchor.ruleId, anchor.selector));
    if (anchor.wildcard || !anchor.selector) {
      keys.push(`axe:${anchor.ruleId}:*@${url}`);
    }
    return keys;
  }
  if (anchor.kind === "mobile") return [mobileFindingKey(url, anchor.checkId)];
  return [signalFindingKey(url, anchor.sourceSignal)];
}

/**
 * Keys a persisted suggestion covers. New URL rows carry the canonical signal
 * in `sourceSignal` and the full URL in `route`; legacy rows keep their old
 * `route` path and wording, so both are normalized here.
 */
export function deriveSuggestionKeys(
  suggestion: SuggestionKeyInput,
  flows: QaFlowRecord[]
): string[] {
  const keys = new Set<string>();
  for (const url of targetUrlsFor(suggestion, flows)) {
    for (const anchor of anchorsFromSourceSignal(suggestion.sourceSignal ?? "")) {
      for (const key of keysForAnchor(anchor, url)) keys.add(key);
    }
  }
  return [...keys];
}

export function collectCoveredFindingKeys(
  suggestions: Array<SuggestionKeyInput>,
  flows: QaFlowRecord[]
): Set<string> {
  const covered = new Set<string>();
  for (const suggestion of suggestions) {
    for (const key of deriveSuggestionKeys(suggestion, flows)) covered.add(key);
  }
  return covered;
}

/** Exact key or legacy wildcard (`axe:<rule>:*@<url>`). */
export function isFindingCovered(key: string, coveredKeys: ReadonlySet<string>): boolean {
  if (coveredKeys.has(key)) return true;
  for (const covered of coveredKeys) {
    if (!covered.includes(":*@")) continue;
    const marker = covered.indexOf(":*@");
    const prefix = covered.slice(0, marker);
    const url = covered.slice(marker + 3);
    if (key.startsWith(`${prefix}:`) && key.endsWith(`@${url}`)) return true;
  }
  return false;
}
