import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { improvementSuggestions, projectFiles } from "@/db/schema";
import { estimateTokens, extractStableSelectors } from "@/lib/mapper-engine";
import { and, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

const actionSchema = z.object({
  action: z.enum(["apply", "dismiss", "restore"]),
});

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
        }
      }
      const [updated] = await db
        .update(improvementSuggestions)
        .set({ status: "applied", updatedAt: new Date() })
        .where(eq(improvementSuggestions.id, sug.id))
        .returning();
      return NextResponse.json({ suggestion: updated, filePatched, tokensUsed: 0 });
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
        }
      }
      const [updated] = await db
        .update(improvementSuggestions)
        .set({ status: "pending", updatedAt: new Date() })
        .where(eq(improvementSuggestions.id, sug.id))
        .returning();
      return NextResponse.json({ suggestion: updated, filePatched, tokensUsed: 0 });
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
