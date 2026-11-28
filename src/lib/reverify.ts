import { eq } from "drizzle-orm";
import { db } from "@/db";
import { projectFiles, projects, qaFlows, type ProjectRecord } from "@/db/schema";
import { isFixtureProject } from "@/lib/mapper-engine";
import { verifyFlow } from "@/lib/flow-verifier";

export type FlowStatus = "OK" | "ADVERTENCIA" | "FALLIDO";

export interface FlowVerdict {
  flowId: number;
  code: string;
  before: FlowStatus;
  after: FlowStatus;
}

/** Worst status wins, so a single broken flow is never reported as OK. */
export function worstStatus(statuses: FlowStatus[]): FlowStatus {
  if (statuses.includes("FALLIDO")) return "FALLIDO";
  if (statuses.includes("ADVERTENCIA")) return "ADVERTENCIA";
  return "OK";
}

const RANK: Record<FlowStatus, number> = { OK: 0, ADVERTENCIA: 1, FALLIDO: 2 };

/**
 * A patch is a regression only when it makes some flow worse. Keeping a flow at
 * ADVERTENCIA for an unrelated reason (a contrast issue in another file) is not
 * a failed change, and treating it as one hides the fix that did work.
 */
export function hasRegression(verdicts: FlowVerdict[]): boolean {
  return verdicts.some((verdict) => RANK[verdict.after] > RANK[verdict.before]);
}

/**
 * Re-runs, in a real browser, every flow that loads `filePath`, and refreshes
 * the project status. Used after a patch changes a file, whether it came from a
 * repair or from an improvement: the file is shared, so the flows are too.
 */
export async function reverifyFileFlows(
  project: ProjectRecord,
  filePath: string
): Promise<FlowVerdict[]> {
  const [allFlows, files] = await Promise.all([
    db.select().from(qaFlows).where(eq(qaFlows.projectId, project.id)),
    db.select().from(projectFiles).where(eq(projectFiles.projectId, project.id)),
  ]);

  const affected = allFlows.filter((flow) => flow.involvedFiles.includes(filePath));
  const verdicts: FlowVerdict[] = [];

  for (const flow of affected) {
    const verified = await verifyFlow({
      flow,
      files,
      projectId: project.id,
      baseUrl: project.baseUrl,
      useFixtureRules: isFixtureProject(project.slug),
    });
    await db
      .update(qaFlows)
      .set({
        status: verified.status,
        durationMs: verified.durationMs,
        steps: verified.steps,
        diagnostics: verified.diagnostics,
        estimatedRepairTokens: verified.estimatedRepairTokens,
        updatedAt: new Date(),
      })
      .where(eq(qaFlows.id, flow.id));

    verdicts.push({
      flowId: flow.id,
      code: flow.code,
      before: flow.status as FlowStatus,
      after: verified.status,
    });
  }

  const flowsNow = await db
    .select({ status: qaFlows.status })
    .from(qaFlows)
    .where(eq(qaFlows.projectId, project.id));
  const statuses = flowsNow.map((row) => row.status as FlowStatus);
  await db
    .update(projects)
    .set({ status: statuses.every((status) => status === "OK") ? "healthy" : "needs_repair" })
    .where(eq(projects.id, project.id));

  return verdicts;
}
