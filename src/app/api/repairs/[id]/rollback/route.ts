import { NextResponse } from "next/server";
import { db } from "@/db";
import { projectFiles, projects, qaFlows, repairRuns } from "@/db/schema";
import { estimateTokens, extractStableSelectors } from "@/lib/mapper-engine";
import { verifyFlow } from "@/lib/flow-verifier";
import { reverifyFileFlows } from "@/lib/reverify";
import { writeProjectFile } from "@/lib/project-writer";
import { isUrlProject, URL_ONLY_DIAGNOSIS_MESSAGE } from "@/lib/project-mode";
import { and, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const repairId = Number(id);
    if (!Number.isInteger(repairId) || repairId <= 0) {
      return NextResponse.json({ error: "ID de reparación inválido." }, { status: 400 });
    }

    const [run] = await db.select().from(repairRuns).where(eq(repairRuns.id, repairId));
    if (!run) {
      return NextResponse.json({ error: "Registro de reparación no encontrado." }, { status: 404 });
    }
    if (run.status === "reverted") {
      return NextResponse.json({ error: "Este parche ya fue revertido." }, { status: 400 });
    }

    const [project] = await db.select().from(projects).where(eq(projects.id, run.projectId));
    if (isUrlProject(project)) {
      return NextResponse.json({ error: URL_ONLY_DIAGNOSIS_MESSAGE }, { status: 400 });
    }

    // Restore exact beforeContent for every patched file: database and disk.
    // A patch that only leaves the database would keep running in the app.
    for (const patch of run.patches) {
      const [file] = await db
        .select()
        .from(projectFiles)
        .where(
          and(
            eq(projectFiles.projectId, run.projectId),
            eq(projectFiles.filePath, patch.filePath)
          )
        );
      if (!file) continue;

      const restored = patch.beforeContent;
      if (project) {
        try {
          await writeProjectFile(project.rootPath, patch.filePath, restored);
        } catch (error) {
          console.error(`No se pudo restaurar ${patch.filePath} en disco:`, error);
        }
      }
      await db
        .update(projectFiles)
        .set({
          content: restored,
          lineCount: restored.split("\n").length,
          estimatedTokens: estimateTokens(restored),
          extractedSelectors: extractStableSelectors(restored, file.route),
          isPatched: restored !== file.originalContent,
          updatedAt: new Date(),
        })
        .where(eq(projectFiles.id, file.id));
    }

    // Re-evaluate every flow that loads the patched files: a rollback can touch
    // several files, and a file is shared by every route that imports it.
    if (project) {
      const paths = [...new Set(run.patches.map((patch) => patch.filePath))];
      for (const filePath of paths) {
        await reverifyFileFlows(project, filePath);
      }
    } else {
      // No project folder at hand (seeded demo): fall back to the flow itself.
      const [flow] = await db.select().from(qaFlows).where(eq(qaFlows.id, run.flowId));
      if (flow) {
        const files = await db
          .select()
          .from(projectFiles)
          .where(eq(projectFiles.projectId, run.projectId));
        const evaluated = await verifyFlow({
          flow,
          files,
          projectId: run.projectId,
          baseUrl: "",
          useFixtureRules: false,
        });
        await db
          .update(qaFlows)
          .set({
            status: evaluated.status,
            durationMs: evaluated.durationMs,
            steps: evaluated.steps,
            diagnostics: evaluated.diagnostics,
            estimatedRepairTokens: evaluated.estimatedRepairTokens,
            updatedAt: new Date(),
          })
          .where(eq(qaFlows.id, flow.id));
      }
    }

    const [updatedRun] = await db
      .update(repairRuns)
      .set({ status: "reverted" })
      .where(eq(repairRuns.id, run.id))
      .returning();

    const allFlows = await db.select().from(qaFlows).where(eq(qaFlows.projectId, run.projectId));
    await db
      .update(projects)
      .set({ status: allFlows.some((f) => f.status !== "OK") ? "needs_repair" : "healthy" })
      .where(eq(projects.id, run.projectId));

    return NextResponse.json({ repair: updatedRun, tokensUsed: 0 });
  } catch (error) {
    console.error("POST /api/repairs/[id]/rollback error:", error);
    return NextResponse.json({ error: "Error al revertir el parche." }, { status: 500 });
  }
}
