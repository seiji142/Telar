import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import {
  improvementSuggestions,
  projectFiles,
  projects,
  qaFlows,
} from "@/db/schema";
import { generateImprovements } from "@/lib/advisor-agent";
import { asc, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  scope: z.enum(["both", "ui_ux", "code"]).default("both"),
  model: z
    .enum([
      "llama-3.3-70b-versatile",
      "llama-3.1-8b-instant",
      "meta-llama/llama-4-scout-17b-16e-instruct",
      "qwen/qwen3-32b",
    ])
    .default("llama-3.3-70b-versatile"),
  groqApiKey: z.string().max(200).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = Number(id);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      return NextResponse.json({ error: "ID de proyecto inválido." }, { status: 400 });
    }

    const raw = await request.json().catch(() => ({}));
    const parsed = bodySchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ error: "Parámetros inválidos." }, { status: 400 });
    }

    const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
    if (!project) {
      return NextResponse.json({ error: "Proyecto no encontrado." }, { status: 404 });
    }

    const [files, flows, existing] = await Promise.all([
      db.select().from(projectFiles).where(eq(projectFiles.projectId, projectId)).orderBy(asc(projectFiles.filePath)),
      db.select().from(qaFlows).where(eq(qaFlows.projectId, projectId)).orderBy(asc(qaFlows.code)),
      db.select().from(improvementSuggestions).where(eq(improvementSuggestions.projectId, projectId)),
    ]);

    const existingTitles = new Set(existing.map((e) => e.title));
    const result = await generateImprovements({
      project,
      files,
      flows,
      scope: parsed.data.scope,
      model: parsed.data.model,
      groqApiKey: parsed.data.groqApiKey,
      existingTitles,
    });

    const created = [];
    const perItemTokens =
      result.suggestions.length > 0
        ? Math.max(80, Math.round(result.totalTokens / result.suggestions.length))
        : 0;

    let idx = existing.length + 1;
    for (const s of result.suggestions) {
      const code = `IMP-${String(idx++).padStart(2, "0")}`;
      const [row] = await db
        .insert(improvementSuggestions)
        .values({
          projectId,
          code,
          category: s.category,
          title: s.title,
          rationale: s.rationale,
          impact: s.impact,
          effort: s.effort,
          viewport: s.viewport,
          filePath: s.filePath,
          route: s.route,
          sourceSignal: s.sourceSignal,
          beforeSnippet: s.beforeSnippet,
          afterSnippet: s.afterSnippet,
          status: "pending",
          provider: result.provider,
          model: result.model,
          tokensUsed: perItemTokens,
        })
        .returning();
      created.push(row);
    }

    return NextResponse.json({
      created,
      count: created.length,
      provider: result.provider,
      model: result.model,
      promptTokens: result.promptTokens,
      completionTokens: result.completionTokens,
      totalTokens: result.totalTokens,
      baselineRepoTokens: result.baselineRepoTokens,
      savingsPercent: result.savingsPercent,
      fallbackNote: result.fallbackNote ?? null,
    });
  } catch (error) {
    console.error("POST /api/projects/[id]/improvements error:", error);
    return NextResponse.json({ error: "Error generando sugerencias de mejora." }, { status: 500 });
  }
}
