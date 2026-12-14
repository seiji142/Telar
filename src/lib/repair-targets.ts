/**
 * The list of things a repair still has to close, rebuilt after every
 * verification. It mirrors what the agent receives as targets, so the loop can
 * say "these are still open" instead of trusting the model's summary.
 */

import type { FlowDiagnostics, FlowStep } from "@/db/schema";
import type { RepairTarget } from "@/lib/repair-agent";
// Relative with extension on purpose: `node --test` loads this module directly
// and cannot resolve the `@/` alias (see the lesson in .ai/context.md).
import { axeTargets, type FileSelectors } from "./axe-targets.ts";
import { consoleTargets } from "./console-targets.ts";

export function remainingTargets(result: {
  steps?: FlowStep[];
  diagnostics?: Partial<Pick<FlowDiagnostics, "discovery" | "tapTargetOffenders" | "axeViolations" | "consoleErrors">>;
  /** Files with their extracted selectors: axe violations name an element, not a file. */
  files?: FileSelectors[];
}): RepairTarget[] {
  const targets: RepairTarget[] = [];
  const seen = new Set<string>();
  const push = (target: RepairTarget) => {
    // A selector identifies one element on the page: the same control in
    // desktop and mobile, or the item plus its step, is one fix.
    if (seen.has(target.selector)) return;
    seen.add(target.selector);
    targets.push(target);
  };

  const stepsById = new Map((result.steps ?? []).map((step) => [step.id, step]));

  for (const item of result.diagnostics?.discovery?.items ?? []) {
    // `finding` is written by the current pass; older rows only carry an
    // offender when the probe measured one.
    if (item.finding !== true && !(item.finding === undefined && item.offenderSelector)) continue;
    const step = item.stepId ? stepsById.get(item.stepId) : undefined;
    push({
      label: step?.label ?? `${item.kind} ${item.selector}`,
      selector: item.selector,
      filePath: item.filePath ?? undefined,
      line: item.line ?? undefined,
      kind: item.kind,
    });
  }

  for (const tap of result.diagnostics?.tapTargetOffenders ?? []) {
    push({
      label: `Tap target ${tap.selector} (${tap.widthPx}×${tap.heightPx}px)`,
      selector: tap.selector,
      filePath: tap.filePath,
      line: tap.line,
      kind: "tap-target",
    });
  }

  // An axe violation is a measured defect with no other owner: without this the
  // flow keeps warning with zero targets and the panel says there is nothing
  // to repair.
  for (const target of axeTargets(result.diagnostics?.axeViolations ?? [], result.files ?? [])) {
    push(target);
  }

  // A console error with a stack frame that resolves to one of the project's
  // files is a repairable defect: without the target it only lived as text.
  for (const target of consoleTargets(result.diagnostics?.consoleErrors ?? [], result.files ?? [])) {
    push(target);
  }

  // A failing step without a discovery item (a declared step, or a legacy row
  // with no `stepId`) is still a target; dedupe keeps the richer item entry.
  for (const step of result.steps ?? []) {
    if (step.status !== "ADVERTENCIA" && step.status !== "FALLIDO") continue;
    push({ label: step.label, selector: step.selector, kind: "step" });
  }

  return targets;
}
