import { NextResponse } from "next/server";
import { db } from "@/db";
import { projectFiles, projects, qaFlows, repairRuns } from "@/db/schema";
import {
  estimateTokens,
  evaluateFlowDeterministically,
  extractStableSelectors,
} from "@/lib/mapper-engine";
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

    // Restore exact beforeContent for every patched file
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

    // Re-evaluate the flow deterministically (0 tokens)
    const [flow] = await db.select().from(qaFlows).where(eq(qaFlows.id, run.flowId));
    if (flow) {
      const files = await db
        .select()
        .from(projectFiles)
        .where(eq(projectFiles.projectId, run.projectId));
      const evaluated = evaluateFlowDeterministically(flow, files);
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
