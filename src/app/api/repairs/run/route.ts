import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { projectFiles, projects, qaFlows, repairRuns } from "@/db/schema";
import {
  estimateTokens,
  evaluateFlowDeterministically,
  extractStableSelectors,
} from "@/lib/mapper-engine";
import { runSurgicalRepair } from "@/lib/repair-agent";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

const ALLOWED_MODELS = [
  "llama-3.3-70b-versatile",
  "llama-3.1-8b-instant",
  "meta-llama/llama-4-scout-17b-16e-instruct",
  "qwen/qwen3-32b",
] as const;

const runRepairSchema = z.object({
  flowId: z.number().int().positive(),
  model: z.enum(ALLOWED_MODELS).default("llama-3.3-70b-versatile"),
  groqApiKey: z.string().max(200).optional(),
});

export async function POST(request: Request) {
  try {
    const raw = await request.json();
    const parsed = runRepairSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Parámetros de reparación inválidos.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { flowId, model, groqApiKey } = parsed.data;
    const [flow] = await db.select().from(qaFlows).where(eq(qaFlows.id, flowId));
    if (!flow) {
      return NextResponse.json({ error: "Flujo no encontrado." }, { status: 404 });
    }

    if (flow.status === "OK") {
      return NextResponse.json(
        {
          error:
            "Este flujo ya está en estado OK. Capa 3 solo se activa sobre flujos FALLIDO o ADVERTENCIA para ahorrar tokens.",
        },
        { status: 400 }
      );
    }

    const [project] = await db.select().from(projects).where(eq(projects.id, flow.projectId));
    if (!project) {
      return NextResponse.json({ error: "Proyecto no encontrado." }, { status: 404 });
    }

    const files = await db
      .select()
      .from(projectFiles)
      .where(eq(projectFiles.projectId, project.id));

    const result = await runSurgicalRepair({
      project,
      flow,
      files,
      model,
      groqApiKey,
    });

    // Persist any surgical patches directly into project_files
    for (const upd of result.updatedFiles) {
      const target = files.find((f) => f.id === upd.fileId);
      if (!target) continue;
      const newSelectors = extractStableSelectors(upd.newContent, target.route);
      await db
        .update(projectFiles)
        .set({
          content: upd.newContent,
          lineCount: upd.newContent.split("\n").length,
          estimatedTokens: estimateTokens(upd.newContent),
          extractedSelectors: newSelectors,
          isPatched: upd.newContent !== target.originalContent,
          updatedAt: new Date(),
        })
        .where(eq(projectFiles.id, upd.fileId));
    }

    // Re-evaluate deterministically (Desktop + Mobile + @axe-core + PNG capture) with 0 AI tokens
    const freshFiles = await db
      .select()
      .from(projectFiles)
      .where(eq(projectFiles.projectId, project.id));
    const diffArg =
      typeof result.pixelDiffPercent === "number" && typeof result.changedPixels === "number"
        ? { pixelDiffPercent: result.pixelDiffPercent, changedPixels: result.changedPixels }
        : undefined;
    const verified = evaluateFlowDeterministically(flow, freshFiles, diffArg);

    const [updatedFlow] = await db
      .update(qaFlows)
      .set({
        status: verified.status,
        durationMs: verified.durationMs,
        steps: verified.steps,
        diagnostics: verified.diagnostics,
        estimatedRepairTokens: verified.estimatedRepairTokens,
        updatedAt: new Date(),
      })
      .where(eq(qaFlows.id, flow.id))
      .returning();

    // Update project overall status
    const allFlows = await db.select().from(qaFlows).where(eq(qaFlows.projectId, project.id));
    const hasRemaining = allFlows.some((f) => f.status !== "OK");
    await db
      .update(projects)
      .set({ status: hasRemaining ? "needs_repair" : "healthy" })
      .where(eq(projects.id, project.id));

    // Persist exact token audit & diff history
    const [savedRun] = await db
      .insert(repairRuns)
      .values({
        projectId: project.id,
        flowId: flow.id,
        flowCode: flow.code,
        flowName: flow.name,
        provider: result.provider,
        model: result.model,
        status: verified.status === "OK" ? "verified" : "failed",
        promptTokens: result.promptTokens,
        completionTokens: result.completionTokens,
        totalTokens: result.totalTokens,
        baselineRepoTokens: result.baselineRepoTokens,
        tokensSaved: result.tokensSaved,
        savingsPercent: result.savingsPercent,
        durationMs: result.durationMs,
        summary: result.summary,
        toolCalls: result.toolCalls,
        patches: result.patches,
        verifiedBefore: result.verifiedBefore,
        verifiedAfter: verified.status,
        beforeSnapshotUrl: result.beforeSnapshotUrl ?? `/api/snapshots/${flow.id}/before.png`,
        afterSnapshotUrl:
          verified.status === "OK"
            ? result.afterSnapshotUrl ?? `/api/snapshots/${flow.id}/after.png`
            : null,
        pixelDiffPercent: verified.status === "OK" ? result.pixelDiffPercent ?? null : null,
      })
      .returning();

    return NextResponse.json({
      repair: savedRun,
      flow: updatedFlow,
      fallbackNote: result.fallbackNote ?? null,
    });
  } catch (error) {
    console.error("POST /api/repairs/run error:", error);
    return NextResponse.json(
      { error: "Error ejecutando el agente reparador de Capa 3." },
      { status: 500 }
    );
  }
}
