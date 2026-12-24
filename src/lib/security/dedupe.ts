import type {
  SecurityFindingDraft,
  SecurityModule,
  SecuritySeverity,
} from "../../db/schema.ts";

export interface ExistingFindingLike {
  id: number;
  findingKey: string;
  kind: string;
  status: string;
}

export interface FindingMergePlan {
  inserts: SecurityFindingDraft[];
  updates: Array<{ id: number; draft: SecurityFindingDraft }>;
  resolveIds: number[];
  unchanged: number;
}

export function moduleOfKind(kind: string): SecurityModule | null {
  if (kind.startsWith("sast")) return "sast";
  if (kind.startsWith("passive")) return "passive";
  if (kind.startsWith("xss")) return "xss";
  if (kind.startsWith("deps")) return "deps";
  if (kind.startsWith("engine")) return "engines";
  return null;
}

/**
 * Pure merge plan for persisted findings. A measured finding is identified by
 * its stable `findingKey`: new keys insert, pending rows refresh, and dismissed
 * / resolved / patched rows never resurrect. Pending rows absent from a module
 * that completed successfully become resolved; a skipped/partial module never
 * resolves anything it did not measure.
 */
export function planFindingMerge(
  existing: ExistingFindingLike[],
  drafts: SecurityFindingDraft[],
  moduleStatus: Partial<Record<SecurityModule, string>>
): FindingMergePlan {
  const existingByKey = new Map(existing.map((row) => [row.findingKey, row]));
  const draftKeys = new Set(drafts.map((draft) => draft.findingKey));
  const inserts: SecurityFindingDraft[] = [];
  const updates: Array<{ id: number; draft: SecurityFindingDraft }> = [];
  const resolveIds: number[] = [];
  let unchanged = 0;

  for (const draft of drafts) {
    const current = existingByKey.get(draft.findingKey);
    if (!current) {
      inserts.push(draft);
    } else if (current.status === "pending") {
      updates.push({ id: current.id, draft });
    } else {
      unchanged += 1;
    }
  }

  for (const row of existing) {
    if (row.status !== "pending" || draftKeys.has(row.findingKey)) continue;
    const moduleId = moduleOfKind(row.kind);
    if (moduleId && moduleStatus[moduleId] === "ok") resolveIds.push(row.id);
  }

  return { inserts, updates, resolveIds, unchanged };
}

/** New critical/high findings not present in the previous finding-key set. */
export function newCriticalOrHigh(
  drafts: Array<{ findingKey: string; severity: string; title: string }>,
  previousKeys: ReadonlySet<string>
): Array<{ findingKey: string; severity: SecuritySeverity; title: string }> {
  return drafts
    .filter(
      (draft) =>
        (draft.severity === "critico" || draft.severity === "alto") &&
        !previousKeys.has(draft.findingKey)
    )
    .map((draft) => ({
      findingKey: draft.findingKey,
      severity: draft.severity as SecuritySeverity,
      title: draft.title,
    }));
}

/** True when the security verification proves the target finding disappeared. */
export function targetFindingResolved(
  targetKey: string,
  drafts: Array<{ findingKey: string }>
): boolean {
  return !drafts.some((draft) => draft.findingKey === targetKey);
}

export interface ProposedRunLike {
  id: number;
  findingId: number;
  status: string;
}

/** Keys measured again that were hidden as resolved/patched (e.g. after a rollback). */
export function reopenedFindingKeys(
  drafts: Array<{ findingKey: string }>,
  existing: Array<{ findingKey: string; status: string }>
): string[] {
  const draftKeys = new Set(drafts.map((draft) => draft.findingKey));
  return existing
    .filter(
      (row) =>
        draftKeys.has(row.findingKey) &&
        (row.status === "resolved" || row.status === "patched")
    )
    .map((row) => row.findingKey);
}

/** One active proposal per finding: returns the newest proposed run, if any. */
export function findActiveProposedRun<T extends ProposedRunLike>(
  runs: T[],
  findingId: number
): T | null {
  let best: T | null = null;
  for (const run of runs) {
    if (run.findingId !== findingId || run.status !== "proposed") continue;
    if (!best || run.id > best.id) best = run;
  }
  return best;
}
