/**
 * Visual evidence for the findings of the automatic discovery.
 *
 * One crop per finding, keyed by the step that produced it, so a repair can
 * photograph the same region before and after the patch. The human rule is
 * simple: if a proposed change is visual, it has to be seen.
 */

import type { FindingEvidence, FlowStep } from "@/db/schema";

/** The region of the page a finding is about. */
export interface EvidenceTarget {
  stepId: string;
  viewport: "desktop" | "mobile";
  selectors: string[];
}

/**
 * Findings of a flow, as capture targets. A covered control and the overlay
 * that covers it share a frame, so the offender comes along when it is not the
 * element itself. Skipped probes are not findings and are not photographed.
 */
export function evidenceTargetsFromSteps(
  steps: FlowStep[] | undefined,
  viewport?: "desktop" | "mobile"
): EvidenceTarget[] {
  const targets: EvidenceTarget[] = [];
  const seen = new Set<string>();
  for (const step of steps ?? []) {
    if (step.origin !== "discovered") continue;
    if (step.status !== "ADVERTENCIA" && step.status !== "FALLIDO") continue;
    const stepViewport = step.measurement?.viewport ?? "desktop";
    if (viewport && stepViewport !== viewport) continue;
    const key = `${step.id}:${stepViewport}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const selectors = [step.selector, step.measurement?.offenderSelector ?? ""].filter(
      (selector): selector is string => selector.length > 0 && selector !== "document"
    );
    if (selectors.length === 0) continue;
    targets.push({ stepId: step.id, viewport: stepViewport, selectors });
  }
  return targets;
}

/** URL the panel asks for a finding's frame. */
export function findingEvidenceUrl(
  flowId: number,
  phase: "before" | "after",
  stepId: string,
  viewport: "desktop" | "mobile"
): string {
  return `/api/snapshots/${flowId}/${phase}.png?step=${encodeURIComponent(stepId)}&viewport=${viewport}`;
}

/**
 * Pairs what the repair aimed at with what the verification found afterwards.
 * `after` is only claimed when the step still exists: a missing probe proves
 * nothing about the patch. The frame is a different question: `afterCaptured`
 * tells whether the verification actually wrote one, because a resolved finding
 * is precisely the one that disappears from the new steps.
 */
export function findingEvidenceFrom(args: {
  targets: EvidenceTarget[];
  before: FlowStep[] | undefined;
  after: FlowStep[] | undefined;
  flowId: number;
  afterCaptured?: (target: EvidenceTarget) => boolean;
}): FindingEvidence[] {
  const { targets, before, after, flowId, afterCaptured } = args;
  const beforeById = new Map((before ?? []).map((step) => [`${step.id}:${step.measurement?.viewport ?? "desktop"}`, step]));
  const afterById = new Map((after ?? []).map((step) => [`${step.id}:${step.measurement?.viewport ?? "desktop"}`, step]));
  const evidence: FindingEvidence[] = [];
  for (const target of targets) {
    const key = `${target.stepId}:${target.viewport}`;
    const original = beforeById.get(key);
    if (!original) continue;
    const current = afterById.get(key);
    const hasAfter = afterCaptured ? afterCaptured(target) : Boolean(current);
    evidence.push({
      stepId: target.stepId,
      viewport: target.viewport,
      label: original.label,
      selector: original.selector,
      beforeUrl: findingEvidenceUrl(flowId, "before", target.stepId, target.viewport),
      afterUrl: hasAfter ? findingEvidenceUrl(flowId, "after", target.stepId, target.viewport) : null,
      beforeStatus: original.status,
      afterStatus: current ? current.status : "absent",
    });
  }
  return evidence;
}
