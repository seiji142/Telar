import { NextResponse } from "next/server";
import { copyFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { db } from "@/db";
import { projectFiles, projects, qaFlows, repairRuns } from "@/db/schema";
import { estimateTokens, extractStableSelectors, isFixtureProject } from "@/lib/mapper-engine";
import { verifyFlow } from "@/lib/flow-verifier";
import { writeProjectFile } from "@/lib/project-writer";
import { screenFileName, screensDirectory } from "@/lib/screens";
import { runSurgicalRepair } from "@/lib/repair-agent";
import { recheckProbe, targetProbe } from "@/lib/discovery/recheck";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

// Models available to a Groq account vary. This list is what the configured key
// can reach; an unknown model answers 404 and the local engine takes over.
const ALLOWED_MODELS = [
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
  "qwen/qwen3.8-27b",
] as const;

const runRepairSchema = z.object({
  flowId: z.number().int().positive(),
  model: z.enum(ALLOWED_MODELS).default("openai/gpt-oss-120b"),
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

    // Verification rewrites the "antes" capture with the patched page. Keep a
    // copy of the pre-repair frame so the evidence pair keeps its meaning.
    const screens = screensDirectory(project.id);
    const beforeFile = path.join(screens, screenFileName(flow.code, "antes", "mobile"));
    const preservedBefore = path.join(screens, `${flow.code.toLowerCase()}-antes-reparacion.png`);
    let preserved = false;
    try {
      await copyFile(beforeFile, preservedBefore);
      preserved = true;
    } catch {
      preserved = false;
    }

    const result = await runSurgicalRepair({
      project,
      flow,
      files,
      model,
      groqApiKey,
      hooks: {
        // The repair is real: the patch lands in the project folder so the
        // running app serves it, and rollback restores it from the same record.
        applyPatchToDisk: async ({ filePath, content }) => {
          await writeProjectFile(project.rootPath, filePath, content);
        },
        verify: async (workingFiles) => {
          const verification = await verifyFlow({
            flow,
            files: workingFiles,
            projectId: project.id,
            baseUrl: project.baseUrl,
            useFixtureRules: isFixtureProject(project.slug),
          });
          return {
            status: verification.status,
            engine: verification.engine,
            summary: verification.diagnostics.summary,
            durationMs: verification.durationMs,
          };
        },
        // The verification persisted the flow again, but the route reads the
        // fresh steps from `updatedFlow` below: asking the database here would
        // read the steps from before the repair.
      },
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

    // Re-evaluate the flow with whatever engine is available (0 AI tokens)
    const diffArg =
      typeof result.pixelDiffPercent === "number" && typeof result.changedPixels === "number"
        ? { pixelDiffPercent: result.pixelDiffPercent, changedPixels: result.changedPixels }
        : undefined;
    const freshFiles = await db
      .select()
      .from(projectFiles)
      .where(eq(projectFiles.projectId, project.id));
    const verified = await verifyFlow({
      flow,
      files: freshFiles,
      projectId: project.id,
      baseUrl: project.baseUrl,
      useFixtureRules: isFixtureProject(project.slug),
      diffInfo: diffArg,
    });

    if (preserved) {
      try {
        await copyFile(preservedBefore, beforeFile);
      } catch (error) {
        console.error("No se pudo restaurar la captura previa a la reparación:", error);
      }
    }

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
        status: verified.status === "OK" && result.patches.length > 0 ? "verified" : "failed",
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

    // Stage 4: the probe that motivated the repair, measured again on the
    // persisted flow. Matching is by step id, so a reordered budget does not
    // break the comparison.
    const probeRecheck = recheckProbe(targetProbe(flow.steps), updatedFlow.steps);
    // Persist it with the flow: the repair history cannot hold it, and the panel
    // has to survive a refresh instead of depending on the request that ran it.
    let finalFlow = updatedFlow;
    if (probeRecheck) {
      const [stored] = await db
        .update(qaFlows)
        .set({ diagnostics: { ...updatedFlow.diagnostics, probeRecheck } })
        .where(eq(qaFlows.id, flow.id))
        .returning();
      finalFlow = stored ?? updatedFlow;
    }

    return NextResponse.json({
      repair: savedRun,
      flow: finalFlow,
      fallbackNote: result.fallbackNote ?? null,
      verifiedBy: verified.engine,
      verifiedAfter: verified.status,
      probeRecheck,
      fallbackVerificationReason: verified.fallbackReason ?? null,
    });
  } catch (error) {
    console.error("POST /api/repairs/run error:", error);
    return NextResponse.json(
      { error: "Error ejecutando el agente reparador de Capa 3." },
      { status: 500 }
    );
  }
}
