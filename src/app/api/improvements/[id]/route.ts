import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import {
  improvementSuggestions,
  projectFiles,
  projects,
  qaFlows,
  type ProjectRecord,
  type QaFlowRecord,
} from "@/db/schema";
import { estimateTokens, extractStableSelectors, isFixtureProject } from "@/lib/mapper-engine";
import { verifyFlow } from "@/lib/flow-verifier";
import { writeProjectFile } from "@/lib/project-writer";
import { and, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

const actionSchema = z.object({
  action: z.enum(["apply", "dismiss", "restore"]),
});

/**
 * An improvement is only real once the running app can serve it, so the change
 * goes to disk too. Rollback of a repair already restores files; an improvement
 * carries its own beforeSnippet, which is what "restore" writes back.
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

/** Re-verifies the flows that load the improved file, in a real browser. */
async function reverifyAffected(
  project: ProjectRecord,
  filePath: string
): Promise<{ code: string; status: string }[]> {
  const [allFlows, files] = await Promise.all([
    db.select().from(qaFlows).where(eq(qaFlows.projectId, project.id)),
    db.select().from(projectFiles).where(eq(projectFiles.projectId, project.id)),
  ]);

  type FlowRow = QaFlowRecord;
  const affected: FlowRow[] = allFlows.filter((flow) => flow.involvedFiles.includes(filePath));
  const results: { code: string; status: string }[] = [];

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
    results.push({ code: flow.code, status: verified.status });
  }

  const flowsNow = await db.select().from(qaFlows).where(eq(qaFlows.projectId, project.id));
  await db
    .update(projects)
    .set({ status: flowsNow.some((f) => f.status !== "OK") ? "needs_repair" : "healthy" })
    .where(eq(projects.id, project.id));

  return results;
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
    let filePatched = false;
    let diskWritten = false;
    let verified: { code: string; status: string }[] = [];

    if (action === "apply" && sug.status !== "applied") {
      if (sug.beforeSnippet && sug.afterSnippet) {
        const [file] = await db
          .select()
          .from(projectFiles)
          .where(
            and(
              eq(projectFiles.projectId, sug.projectId),
              eq(projectFiles.filePath, sug.filePath)
            )
          );
        if (file && file.content.includes(sug.beforeSnippet)) {
          const next = file.content.replace(sug.beforeSnippet, sug.afterSnippet);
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
          if (project) verified = await reverifyAffected(project, sug.filePath);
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
          if (project) verified = await reverifyAffected(project, sug.filePath);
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
