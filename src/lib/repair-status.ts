/**
 * How a repair run should be labelled in the panel.
 *
 * A patch that fixed a measured audit check but no *discovered* finding did real
 * work: the mobile audit runs on every flow, while discovery findings are only
 * the ones the probes happened to produce. Labelling that "failed" contradicts
 * the screen, which now shows the check green.
 *
 * A run with nothing to aim at is not a failure either: the flow reached the
 * agent with no findings and no failing step, so the honest word is "no
 * changes", not "failed".
 *
 * - `verified`: the flow is OK and at least one patch was applied.
 * - `partial`: the flow still warns, but something measurable improved.
 * - `failed`: there were targets and nothing improved.
 * - `no_changes`: the run started with no targets at all.
 */
export type RepairStatus = "verified" | "partial" | "failed" | "no_changes";

export interface RepairStatusInput {
  flowStatus: "OK" | "ADVERTENCIA" | "FALLIDO";
  /** Patches the gate accepted and wrote to the project. */
  patches: number;
  /** Discovery findings that the re-check marked as resolved. */
  resolvedFindings: number;
  failingChecksBefore: number;
  failingChecksAfter: number;
  /**
   * False when the final verification fell back to the heuristic: its audit
   * checks are all green by construction, so comparing them would report an
   * improvement nobody measured.
   */
  checksMeasured: boolean;
  /** Targets the flow had when the run started (findings + failing steps). */
  targetsAtStart: number;
  /**
   * The run stopped on its measured token budget. Work already applied is not a
   * verdict on the patch: with something on disk the honest word is `partial`.
   */
  budgetExhausted?: boolean;
}

export function repairStatusFor(input: RepairStatusInput): RepairStatus {
  if (input.patches === 0) {
    // Nothing to fix is not a failure: no target, no work, no lie.
    return input.targetsAtStart === 0 ? "no_changes" : "failed";
  }
  if (input.flowStatus === "OK") return "verified";
  if (input.budgetExhausted) return "partial";
  if (input.resolvedFindings > 0) return "partial";
  if (input.checksMeasured && input.failingChecksAfter < input.failingChecksBefore) return "partial";
  return "failed";
}

/** Audit checks that do not pass, so the route can compare before and after. */
export function failingChecks(diagnostics: { mobileAudit?: { checks?: { pass: boolean }[] } } | null | undefined): number {
  return (diagnostics?.mobileAudit?.checks ?? []).filter((check) => !check.pass).length;
}
