/**
 * Turns a ranked candidate list into the probes a viewport will actually run.
 * Truncation is by priority. Sampling between runs is intentionally absent.
 */

import type { DiscoveryItem, FlowStep, SkipReason } from "@/db/schema";
import type { HoverCandidate } from "@/lib/discovery/ranker";

export const DISCOVERY_LIMITS = {
  hover: 3,
  scrollBox: 1,
  documentScroll: 1,
  clicks: 2,
  /**
   * Tabs are not planned probes: they are a series run after the queue, because
   * each press depends on where the previous one left the focus. Desktop only.
   */
  tabs: 8,
  clockMs: 2500,
} as const;

/** A covered control costs one evaluate per candidate; three is plenty per probe. */
export const COVERAGE_CHECKS_PER_PROBE = 3;

/** Upper bound for one probe's action (hover, click, scroll). */
export const PROBE_ACTION_TIMEOUT_MS = 4000;

/**
 * How long a probe may wait for its action: never longer than the clock that is
 * left, never more than the normal action timeout. Without it the clock only
 * stopped the queue between probes and three expiring hovers cost 12 s against a
 * budget of 2.5 s. The floor keeps a probe from being given an impossible zero.
 */
export function probeTimeoutMs(remainingMs: number): number {
  return Math.max(250, Math.min(PROBE_ACTION_TIMEOUT_MS, Math.floor(remainingMs)));
}

/**
 * What the discovery panel says about a probe.
 *
 * A skip reason wins, because it explains why the probe did not run. A finding
 * beats "no effect": a probe that triggered errors or a 4xx without moving the
 * geometry did have an effect, it just was not geometric — counting it as
 * "sin efecto" hid the finding from the panel that exists to show it.
 */
export function discoveryOutcome(
  step: Pick<FlowStep, "status" | "skipReason" | "probeEffect">
): DiscoveryItem["outcome"] {
  const skip = step.skipReason;
  if (
    skip === "budget" ||
    skip === "absent" ||
    skip === "unactionable" ||
    skip === "not-safe" ||
    skip === "touch" ||
    skip === "not-applicable" ||
    skip === "navigation" ||
    skip === "repeat"
  ) {
    return skip;
  }
  if (step.status === "ADVERTENCIA" || step.status === "FALLIDO") return "tested";
  return step.probeEffect === "none" ? "no-effect" : "tested";
}

export type ProbeKind = "hover" | "scroll" | "click";
export type ProbeSource =
  | "css-hover"
  | "source-hover"
  | "scroll-container"
  | "disclosure"
  | "document-scroll"
  | "residual-button";

export interface PlannedProbe {
  kind: ProbeKind;
  source: ProbeSource;
  selector: string;
  value: string;
  /** Document-scroll is dropped before hovers when the clock is already gone. */
  dropFirst: boolean;
  note?: string;
}

export interface PlanInput {
  hovers: HoverCandidate[];
  hoverTotal: number;
  scrollBoxes: Array<{ selector: string; excess: number }>;
  documentScroll: boolean;
  disclosures: string[];
  residualButtons: string[];
  /** Selectors that already produced a finding. They replay before the census fills the rest. */
  priorSelectors: string[];
  /**
   * Selectors the flow already clicks. Clicking them again in the same run is a
   * second action on the same control: a coupon applied twice is not a probe.
   */
  alreadyClicked?: string[];
  isMobile: boolean;
}

function probeId(kind: string, selector: string): string {
  const slug = selector.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 48) || "probe";
  return `disc-${kind}-${slug}`;
}

export function discoveryStepId(kind: string, selector: string): string {
  return probeId(kind, selector);
}

export function planProbes(input: PlanInput): PlannedProbe[] {
  const planned: PlannedProbe[] = [];
  const used = new Set<string>();
  const take = (probe: PlannedProbe) => {
    const key = `${probe.kind}:${probe.selector}`;
    if (used.has(key)) return;
    used.add(key);
    planned.push(probe);
  };

  const hoverNote = input.hoverTotal > DISCOVERY_LIMITS.hover ? `${DISCOVERY_LIMITS.hover} de ${input.hoverTotal}` : undefined;
  const hoverBySelector = new Map(input.hovers.map((hover) => [hover.selector, hover]));
  const alreadyClicked = new Set(input.alreadyClicked ?? []);
  const clickable = (selector: string) => !alreadyClicked.has(selector);

  for (const selector of input.priorSelectors) {
    const known = hoverBySelector.get(selector);
    if (known && !input.isMobile && planned.filter((probe) => probe.kind === "hover").length < DISCOVERY_LIMITS.hover) {
      take({ kind: "hover", source: known.source, selector, value: "", dropFirst: false, note: hoverNote });
    }
  }

  if (!input.isMobile) {
    for (const hover of input.hovers) {
      if (planned.filter((probe) => probe.kind === "hover").length >= DISCOVERY_LIMITS.hover) break;
      take({ kind: "hover", source: hover.source, selector: hover.selector, value: "", dropFirst: false, note: hoverNote });
    }
  }

  const box = [...input.scrollBoxes].sort((a, b) => b.excess - a.excess)[0];
  if (box) {
    take({
      kind: "scroll",
      source: "scroll-container",
      selector: box.selector,
      value: "bottom",
      dropFirst: false,
    });
  }

  for (const selector of input.disclosures) {
    if (planned.filter((probe) => probe.kind === "click").length >= DISCOVERY_LIMITS.clicks) break;
    if (!clickable(selector)) continue;
    take({ kind: "click", source: "disclosure", selector, value: "", dropFirst: false });
  }

  for (const selector of input.residualButtons) {
    if (planned.filter((probe) => probe.kind === "click").length >= DISCOVERY_LIMITS.clicks) break;
    if (!clickable(selector)) continue;
    take({ kind: "click", source: "residual-button", selector, value: "", dropFirst: false });
  }

  if (input.documentScroll) {
    take({
      kind: "scroll",
      source: "document-scroll",
      selector: "document",
      value: "bottom",
      dropFirst: true,
    });
  }

  return planned;
}

/**
 * When the clock is already spent, document scroll goes before any hover.
 * Hovers that already ran are not un-run; this only drops what has not started.
 */
export function cutPlanForClock(plan: PlannedProbe[], remainingMs: number): { keep: PlannedProbe[]; cut: PlannedProbe[] } {
  if (remainingMs >= 200) return { keep: plan, cut: [] };
  const cut = new Set<PlannedProbe>();
  for (const probe of plan) {
    if (probe.dropFirst) cut.add(probe);
  }
  if (cut.size === 0) {
    for (const probe of [...plan].reverse()) {
      if (probe.kind === "hover") {
        cut.add(probe);
        break;
      }
    }
  }
  return {
    keep: plan.filter((probe) => !cut.has(probe)),
    cut: plan.filter((probe) => cut.has(probe)),
  };
}

export function ensureDiscoverStep(steps: FlowStep[]): FlowStep[] {
  if (steps.some((step) => step.action === "discover")) return steps;
  const order = steps.length + 1;
  return [
    ...steps,
    {
      id: `discover-${order}`,
      order,
      action: "discover",
      selector: "discover",
      selectorStrategy: "css",
      label: "Descubrir interacciones",
      value: "",
      status: "OK",
      durationMs: 1,
      origin: "discovered",
    },
  ];
}

export function priorFindingSelectors(steps: FlowStep[]): string[] {
  return steps
    .filter((step) => step.origin === "discovered" && step.action !== "discover")
    .filter((step) => (step.measurement?.overflowPx ?? 0) > 0 || (step.measurement?.seriousAxe ?? 0) > 0)
    .map((step) => step.selector);
}

/**
 * "The clock ran out" is a claim about the clock, not about any cut. A
 * navigation invalidates the census and cuts the rest of the queue too; the
 * panel was calling both "budget exhausted" and contradicting itself next to
 * "cut by budget: 0".
 */
export function budgetExhaustedFrom(reason: SkipReason, cutCount: number): boolean {
  return reason === "budget" && cutCount > 0;
}
