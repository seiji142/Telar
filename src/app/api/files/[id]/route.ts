import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { projectFiles } from "@/db/schema";
import { estimateTokens, extractStableSelectors } from "@/lib/mapper-engine";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

const patchFileSchema = z.object({
  content: z.string().min(1).max(80000).optional(),
  resetToOriginal: z.boolean().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const fileId = Number(id);
    if (!Number.isInteger(fileId) || fileId <= 0) {
      return NextResponse.json({ error: "ID de archivo inválido." }, { status: 400 });
    }

    const [file] = await db.select().from(projectFiles).where(eq(projectFiles.id, fileId));
    if (!file) {
      return NextResponse.json({ error: "Archivo no encontrado." }, { status: 404 });
    }

    const body = await request.json();
    const parsed = patchFileSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Contenido inválido." }, { status: 400 });
    }

    const nextContent = parsed.data.resetToOriginal
      ? file.originalContent
      : parsed.data.content ?? file.content;

    const selectors = extractStableSelectors(nextContent, file.route);
    const [updated] = await db
      .update(projectFiles)
      .set({
        content: nextContent,
        lineCount: nextContent.split("\n").length,
        estimatedTokens: estimateTokens(nextContent),
        extractedSelectors: selectors,
        isPatched: nextContent !== file.originalContent,
        updatedAt: new Date(),
      })
      .where(eq(projectFiles.id, fileId))
      .returning();

    return NextResponse.json({ file: updated });
  } catch (error) {
    console.error("PATCH /api/files/[id] error:", error);
    return NextResponse.json({ error: "No se pudo actualizar el archivo fuente." }, { status: 500 });
  }
}
