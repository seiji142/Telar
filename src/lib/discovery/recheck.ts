/**
 * Stage 4 of the interaction discovery: prove the repair by re-measuring the
 * probe that motivated it, instead of trusting a flow-level verdict.
 *
 * Matching is by step id. Discovery ids are derived from the probe kind and its
 * selector, so the same probe keeps its id across runs even when the budget
 * shuffled the order or another probe was cut.
 */

import type { FlowStep, ProbeRecheck } from "@/db/schema";

export type { ProbeRecheck };

/** The worst discovered finding of a flow: the probe a repair is aiming at. */
export function targetProbe(steps: FlowStep[] | undefined): FlowStep | null {
  const discovered = (steps ?? []).filter(
    (step) => step.origin === "discovered" && step.action !== "discover" && step.action !== "goto"
  );
  const failing = discovered.filter((step) => step.status === "ADVERTENCIA" || step.status === "FALLIDO");
  if (failing.length === 0) return null;
  return failing.reduce((worst, step) =>
    (step.measurement?.overflowPx ?? 0) > (worst.measurement?.overflowPx ?? 0) ? step : worst
  );
}

export function recheckProbe(before: FlowStep | null, after: FlowStep[] | undefined): ProbeRecheck | null {
  if (!before) return null;
  const match = (after ?? []).find((step) => step.id === before.id);
  const afterStatus: ProbeRecheck["afterStatus"] = match ? match.status : "absent";
  // `rememberAbsentPriors` re-adds a probe the new pass did not produce as
  // OMITIDO/absent. That is the defect no longer reproducing, which is exactly
  // what the patch was aiming at; calling it "still failing" reported a fix as
  // a failure. A probe missing from the whole run is different: that proves
  // nothing.
  const notReproduced = Boolean(match && match.status === "OMITIDO" && match.skipReason === "absent");
  return {
    stepId: before.id,
    selector: before.selector,
    kind: before.probe?.kind ?? before.action,
    viewport: before.measurement?.viewport ?? "desktop",
    beforeStatus: before.status,
    afterStatus,
    beforeOverflowPx: before.measurement?.overflowPx ?? 0,
    afterOverflowPx: match?.measurement?.overflowPx ?? 0,
    resolved: afterStatus === "OK" || notReproduced,
    notReproduced,
  };
}
