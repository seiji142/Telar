import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import {
  improvementSuggestions,
  projectFiles,
  projects,
  qaFlows,
  repairRuns,
  type ProjectRecord,
} from "@/db/schema";
import {
  computeSimpleDiff,
  estimateTokens,
  extractStableSelectors,
} from "@/lib/mapper-engine";
import { reverifyFileFlows, hasRegression, worstStatus, type FlowStatus } from "@/lib/reverify";
import { writeProjectFile } from "@/lib/project-writer";
import { isUrlProject, URL_ONLY_DIAGNOSIS_MESSAGE } from "@/lib/project-mode";
import { and, desc, eq, ne } from "drizzle-orm";

export const dynamic = "force-dynamic";

const actionSchema = z.object({
  action: z.enum(["apply", "dismiss", "restore"]),
});

const PROVIDER = "mejora-ia";

/**
 * An improvement is only real once the running app can serve it, so the change
 * goes to disk too, and every flow that loads the file is re-verified.
 */
async function writeToProject(
  projectId: number,
  filePath: string,
  content: string
): Promise<ProjectRecord | null> {
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
  if (!project) return null;
  try {
    await writeProjectFile(project.rootPath, filePath, content);
    return project;
  } catch (error) {
    console.error(`No se pudo escribir ${filePath} en disco:`, error);
    return null;
  }
}

/**
 * Improvements share the repair history: one list, one rollback path, one place
 * to see what changed on disk. The run is tagged with the suggestion code so it
 * can be matched again when the suggestion is restored.
 */
async function recordRun(params: {
  suggestionId: number;
  projectId: number;
  code: string;
  title: string;
  model: string;
  filePath: string;
  beforeContent: string;
  afterContent: string;
  searchBlock: string;
  replaceBlock: string;
  summary: string;
  durationMs: number;
  flowId: number;
  verifiedBefore: FlowStatus;
  verifiedAfter: FlowStatus;
  regressed: boolean;
  diff: { added: number; removed: number };
}) {
  const [run] = await db
    .insert(repairRuns)
    .values({
      projectId: params.projectId,
      flowId: params.flowId,
      flowCode: params.code,
      flowName: params.title,
      provider: PROVIDER,
      model: params.model,
      status: params.verifiedAfter === "OK" || !params.regressed ? "verified" : "failed",
      totalTokens: 0,
      durationMs: params.durationMs,
      summary: params.summary,
      toolCalls: [
        {
          step: 1,
          tool: "apply_surgical_patch",
          args: { file_path: params.filePath, suggestion_id: params.suggestionId },
          resultSummary: `Mejora ${params.code} aplicada en ${params.filePath}`,
          durationMs: params.durationMs,
          tokens: 0,
        },
      ],
      patches: [
        {
          filePath: params.filePath,
          searchBlock: params.searchBlock,
          replaceBlock: params.replaceBlock,
          beforeContent: params.beforeContent,
          afterContent: params.afterContent,
          linesAdded: params.diff.added,
          linesRemoved: params.diff.removed,
          explanation: params.summary,
        },
      ],
      verifiedBefore: params.verifiedBefore,
      verifiedAfter: params.verifiedAfter,
      pixelDiffPercent: null,
    })
    .returning();
  return run;
}

async function markRunReverted(projectId: number, code: string) {
  const [run] = await db
    .select()
    .from(repairRuns)
    .where(
      and(
        eq(repairRuns.projectId, projectId),
        eq(repairRuns.flowCode, code),
        eq(repairRuns.provider, PROVIDER),
        ne(repairRuns.status, "reverted")
      )
    )
    .orderBy(desc(repairRuns.id))
    .limit(1);
  if (!run) return null;
  const [updated] = await db
    .update(repairRuns)
    .set({ status: "reverted" })
    .where(eq(repairRuns.id, run.id))
    .returning();
  return updated;
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const suggestionId = Number(id);
    if (!Number.isInteger(suggestionId) || suggestionId <= 0) {
      return NextResponse.json({ error: "ID inválido." }, { status: 400 });
    }

    const raw = await request.json();
    const parsed = actionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ error: "Acción inválida." }, { status: 400 });
    }

    const [sug] = await db
      .select()
      .from(improvementSuggestions)
      .where(eq(improvementSuggestions.id, suggestionId));
    if (!sug) {
      return NextResponse.json({ error: "Sugerencia no encontrada." }, { status: 404 });
    }

    const { action } = parsed.data;
    if (action !== "dismiss") {
      const [project] = await db.select().from(projects).where(eq(projects.id, sug.projectId));
      if (isUrlProject(project)) {
        return NextResponse.json({ error: URL_ONLY_DIAGNOSIS_MESSAGE }, { status: 400 });
      }
    }
    let filePatched = false;
    let diskWritten = false;
    let verified: { code: string; before: FlowStatus; after: FlowStatus }[] = [];

    if (action === "apply") {
      if (sug.status === "applied") {
        return NextResponse.json(
          { error: "Esta mejora ya está aplicada. Restaurala antes de volver a aplicarla." },
          { status: 409 }
        );
      }

      if (!sug.beforeSnippet || !sug.afterSnippet) {
        return NextResponse.json(
          { error: "La sugerencia no trae un parche aplicable (antes/después vacíos)." },
          { status: 409 }
        );
      }

      {
        const [file] = await db
          .select()
          .from(projectFiles)
          .where(
            and(
              eq(projectFiles.projectId, sug.projectId),
              eq(projectFiles.filePath, sug.filePath)
            )
          );

        if (!file || !file.content.includes(sug.beforeSnippet)) {
          // Leave the suggestion pending: nothing changed, so nothing was applied.
          return NextResponse.json(
            {
              error: `El fragmento original ya no está en ${sug.filePath}. La mejora quedó sin aplicar.`,
            },
            { status: 409 }
          );
        }

        const startedAt = Date.now();
        const next = file.content.replace(sug.beforeSnippet, sug.afterSnippet);

        // Disk first: if the file cannot be written, nothing else may claim the
        // improvement was applied.
        const project = await writeToProject(sug.projectId, sug.filePath, next);
        if (!project) {
          return NextResponse.json(
            { error: `No se pudo escribir ${sug.filePath} en la carpeta del proyecto.` },
            { status: 500 }
          );
        }
        diskWritten = true;

        await db
          .update(projectFiles)
          .set({
            content: next,
            lineCount: next.split("\n").length,
            estimatedTokens: estimateTokens(next),
            extractedSelectors: extractStableSelectors(next, file.route),
            isPatched: next !== file.originalContent,
            updatedAt: new Date(),
          })
          .where(eq(projectFiles.id, file.id));
        filePatched = true;

        {
          const verdicts = await reverifyFileFlows(project, sug.filePath);
          verified = verdicts.map(({ code, before, after }) => ({ code, before, after }));

          // flowId is not nullable, and the history is grouped by flow, so the
          // run hangs off the first flow that loads this file.
          const flowId =
            verdicts[0]?.flowId ??
            (
              await db
                .select({ id: qaFlows.id })
                .from(qaFlows)
                .where(eq(qaFlows.projectId, sug.projectId))
                .limit(1)
            )[0]?.id;

          if (flowId) {
            const diff = computeSimpleDiff(file.content, next);
            const verdictSummary =
              verdicts.length > 0
                ? verdicts.map((v) => `${v.code}: ${v.before} → ${v.after}`).join(" · ")
                : "ningún flujo carga este archivo: no se re-ejecutó el navegador";
            await recordRun({
              suggestionId: sug.id,
              projectId: sug.projectId,
              code: sug.code,
              title: sug.title,
              model: sug.model,
              filePath: sug.filePath,
              beforeContent: file.content,
              afterContent: next,
              searchBlock: sug.beforeSnippet,
              replaceBlock: sug.afterSnippet,
              summary: `${sug.title}. ${verdictSummary}`,
              durationMs: Date.now() - startedAt,
              flowId,
              verifiedBefore: worstStatus(verdicts.map((v) => v.before)),
              verifiedAfter: worstStatus(verdicts.map((v) => v.after)),
              regressed: hasRegression(verdicts),
              diff,
            });
          }
        }
      }

      const [updated] = await db
        .update(improvementSuggestions)
        .set({ status: "applied", updatedAt: new Date() })
        .where(eq(improvementSuggestions.id, sug.id))
        .returning();
      return NextResponse.json({
        suggestion: updated,
        filePatched,
        diskWritten,
        verified,
        tokensUsed: 0,
      });
    }

    if (action === "restore") {
      if (sug.status === "applied" && sug.beforeSnippet && sug.afterSnippet) {
        const [file] = await db
          .select()
          .from(projectFiles)
          .where(
            and(
              eq(projectFiles.projectId, sug.projectId),
              eq(projectFiles.filePath, sug.filePath)
            )
          );
        if (file && file.content.includes(sug.afterSnippet)) {
          const next = file.content.replace(sug.afterSnippet, sug.beforeSnippet);
          const project = await writeToProject(sug.projectId, sug.filePath, next);
          diskWritten = Boolean(project);
          await db
            .update(projectFiles)
            .set({
              content: next,
              lineCount: next.split("\n").length,
              estimatedTokens: estimateTokens(next),
              extractedSelectors: extractStableSelectors(next, file.route),
              isPatched: next !== file.originalContent,
              updatedAt: new Date(),
            })
            .where(eq(projectFiles.id, file.id));
          filePatched = true;
          if (project) {
            const verdicts = await reverifyFileFlows(project, sug.filePath);
            verified = verdicts.map(({ code, before, after }) => ({ code, before, after }));
            await markRunReverted(sug.projectId, sug.code);
          }
        }
      }
      const [updated] = await db
        .update(improvementSuggestions)
        .set({ status: "pending", updatedAt: new Date() })
        .where(eq(improvementSuggestions.id, sug.id))
        .returning();
      return NextResponse.json({
        suggestion: updated,
        filePatched,
        diskWritten,
        verified,
        tokensUsed: 0,
      });
    }

    // dismiss
    const [updated] = await db
      .update(improvementSuggestions)
      .set({ status: "dismissed", updatedAt: new Date() })
      .where(eq(improvementSuggestions.id, sug.id))
      .returning();

    return NextResponse.json({ suggestion: updated, filePatched: false, tokensUsed: 0 });
  } catch (error) {
    console.error("PATCH /api/improvements/[id] error:", error);
    return NextResponse.json({ error: "Error actualizando la sugerencia." }, { status: 500 });
  }
}
