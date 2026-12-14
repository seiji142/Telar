/**
 * Visual evidence for the findings of the automatic discovery.
 *
 * One crop per finding, keyed by the step that produced it, so a repair can
 * photograph the same region before and after the patch. The human rule is
 * simple: if a proposed change is visual, it has to be seen.
 */

import type { DiscoveryReport, FindingEvidence, FlowDiagnostics, FlowStep } from "@/db/schema";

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

/**
 * Findings of the stored discovery report, as capture targets. The report keeps
 * both viewports; `flow.steps` merges them into one row per probe, so this is
 * the only place the mobile frame can be asked for.
 */
export function evidenceTargetsFromDiscovery(report: DiscoveryReport | undefined): EvidenceTarget[] {
  const targets: EvidenceTarget[] = [];
  const seen = new Set<string>();
  for (const item of report?.items ?? []) {
    // `finding` is written by the current pass; older rows only carry an
    // offender when the probe measured one.
    if (item.finding !== true && !(item.finding === undefined && item.offenderSelector)) continue;
    const stepId = item.stepId;
    if (!stepId) continue;
    const key = `${stepId}:${item.viewport}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const selectors = [item.selector, item.offenderSelector ?? ""].filter(
      (selector): selector is string => selector.length > 0 && selector !== "document"
    );
    if (selectors.length === 0) continue;
    targets.push({ stepId, viewport: item.viewport, selectors });
  }
  return targets;
}

/** One target per step and viewport; the first group wins. */
export function mergeEvidenceTargets(...groups: Array<EvidenceTarget[] | undefined>): EvidenceTarget[] {
  const merged = new Map<string, EvidenceTarget>();
  for (const group of groups) {
    for (const target of group ?? []) {
      const key = `${target.stepId}:${target.viewport}`;
      if (!merged.has(key)) merged.set(key, target);
    }
  }
  return [...merged.values()];
}

type AuditDiagnostics = Pick<FlowDiagnostics, "tapTargetOffenders" | "axeViolations"> | null | undefined;

interface AuditFinding extends EvidenceTarget {
  label: string;
}

/** `#list` -> `list`, `[data-testid="list"]` -> `data-testid-list`: safe in a file name. */
function selectorSlug(selector: string): string {
  const slug = selector
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "element";
}

/**
 * Audit findings (a tap target too small, an axe rule on an element) are not
 * probes: they have no step to borrow a frame from, so each one names its own
 * crop. Every frame is keyed by the element it is about, which is what makes
 * the before/after pair line up.
 */
function auditFindings(diagnostics: AuditDiagnostics): Map<string, AuditFinding> {
  const found = new Map<string, AuditFinding>();
  for (const tap of diagnostics?.tapTargetOffenders ?? []) {
    if (!tap.selector) continue;
    const stepId = `tap-${selectorSlug(tap.selector)}`;
    const key = `${stepId}:mobile`;
    if (found.has(key)) continue;
    found.set(key, {
      stepId,
      viewport: "mobile",
      selectors: [tap.selector],
      label: `Tap target ${tap.selector} (${tap.widthPx}×${tap.heightPx}px)`,
    });
  }
  for (const violation of diagnostics?.axeViolations ?? []) {
    if (!violation.selector) continue;
    const stepId = `axe-${selectorSlug(violation.ruleId)}-${selectorSlug(violation.selector)}`;
    // `both` is reported as one row: each viewport still gets its own frame.
    const viewports = violation.viewport === "both" ? (["desktop", "mobile"] as const) : [violation.viewport];
    for (const viewport of viewports) {
      const key = `${stepId}:${viewport}`;
      if (found.has(key)) continue;
      found.set(key, {
        stepId,
        viewport,
        selectors: [violation.selector],
        label: `axe ${violation.ruleId}: ${violation.description} (${violation.selector})`,
      });
    }
  }
  return found;
}

/** Audit findings as capture targets, so a repair photographs the same region. */
export function evidenceTargetsFromAudit(diagnostics: AuditDiagnostics): EvidenceTarget[] {
  return [...auditFindings(diagnostics).values()].map(({ stepId, viewport, selectors }) => ({
    stepId,
    viewport,
    selectors,
  }));
}

/**
 * Pairs an audit finding with the same measurement after the patch: absent
 * means resolved. A target that was not an audit finding before is ignored, so
 * this can run over the same target list the probes use.
 */
export function auditEvidenceFrom(args: {
  targets: EvidenceTarget[];
  before: AuditDiagnostics;
  after: AuditDiagnostics;
  flowId: number;
  afterCaptured?: (target: EvidenceTarget) => boolean;
}): FindingEvidence[] {
  const before = auditFindings(args.before);
  const after = auditFindings(args.after);
  const evidence: FindingEvidence[] = [];
  for (const target of args.targets) {
    const key = `${target.stepId}:${target.viewport}`;
    const original = before.get(key);
    if (!original) continue;
    const stillThere = after.has(key);
    const hasAfter = args.afterCaptured ? args.afterCaptured(target) : stillThere;
    evidence.push({
      stepId: target.stepId,
      viewport: target.viewport,
      label: original.label,
      selector: original.selectors[0],
      beforeUrl: findingEvidenceUrl(args.flowId, "before", target.stepId, target.viewport),
      afterUrl: hasAfter ? findingEvidenceUrl(args.flowId, "after", target.stepId, target.viewport) : null,
      beforeStatus: "ADVERTENCIA",
      afterStatus: stillThere ? "ADVERTENCIA" : "absent",
      resolved: !stillThere,
    });
  }
  return evidence;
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
  // `before`/`after` are merged steps: one row per probe id, keeping the worst
  // viewport. The map by id+viewport handles per-viewport flows; the by-id map
  // is the fallback that lets a mobile target find its merged row instead of
  // being silently dropped.
  const beforeByKey = new Map((before ?? []).map((step) => [`${step.id}:${step.measurement?.viewport ?? "desktop"}`, step]));
  const beforeById = new Map((before ?? []).map((step) => [step.id, step]));
  const afterByKey = new Map((after ?? []).map((step) => [`${step.id}:${step.measurement?.viewport ?? "desktop"}`, step]));
  const afterById = new Map((after ?? []).map((step) => [step.id, step]));
  const evidence: FindingEvidence[] = [];
  for (const target of targets) {
    const key = `${target.stepId}:${target.viewport}`;
    const original = beforeByKey.get(key) ?? beforeById.get(target.stepId);
    if (!original) continue;
    const current = afterByKey.get(key) ?? afterById.get(target.stepId);
    const hasAfter = afterCaptured ? afterCaptured(target) : Boolean(current);
    // Same rule as the probe recheck: a prior finding re-added as OMITIDO/absent
    // stopped reproducing, which is the outcome the patch was aiming at.
    const resolved = Boolean(
      current && (current.status === "OK" || (current.status === "OMITIDO" && current.skipReason === "absent"))
    );
    evidence.push({
      stepId: target.stepId,
      viewport: target.viewport,
      label: original.label,
      selector: original.selector,
      beforeUrl: findingEvidenceUrl(flowId, "before", target.stepId, target.viewport),
      afterUrl: hasAfter ? findingEvidenceUrl(flowId, "after", target.stepId, target.viewport) : null,
      beforeStatus: original.status,
      afterStatus: current ? current.status : "absent",
      resolved,
    });
  }
  return evidence;
}
