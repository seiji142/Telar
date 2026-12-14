import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  improvementSuggestions,
  projectFiles,
  projects,
  qaFlows,
  repairRuns,
} from "@/db/schema";
import { ensureSeeded } from "@/db/seed";
import { buildProjectMapContract } from "@/lib/mapper-engine";
import { externalProviderEnabled } from "@/lib/repair-routing";
import { defaultWorktreesRoot, removeSandbox, sandboxPathFor } from "@/lib/repair-sandbox";
import { asc, desc, eq } from "drizzle-orm";
import { z } from "zod";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await ensureSeeded();
    const { id } = await context.params;
    const projectId = Number(id);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      return NextResponse.json({ error: "ID de proyecto inválido." }, { status: 400 });
    }

    const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
    if (!project) {
      return NextResponse.json({ error: "Proyecto no encontrado." }, { status: 404 });
    }

    const [files, flows, repairs, suggestions] = await Promise.all([
      db.select().from(projectFiles).where(eq(projectFiles.projectId, projectId)).orderBy(asc(projectFiles.filePath)),
      db.select().from(qaFlows).where(eq(qaFlows.projectId, projectId)).orderBy(asc(qaFlows.code)),
      db.select().from(repairRuns).where(eq(repairRuns.projectId, projectId)).orderBy(desc(repairRuns.createdAt)),
      db
        .select()
        .from(improvementSuggestions)
        .where(eq(improvementSuggestions.projectId, projectId))
        .orderBy(asc(improvementSuggestions.id)),
    ]);

    const contract = buildProjectMapContract(project, files, flows, repairs, suggestions);

    return NextResponse.json({
      project,
      files,
      flows,
      repairs,
      suggestions,
      contract,
      groqEnvConfigured: Boolean(process.env.GROQ_API_KEY?.trim()),
      groqSecondaryConfigured: Boolean(process.env.GROQ_API_KEY_2?.trim()),
      // Machine-level switch only: the project flag lives on `project`. The
      // panel disables the toggle when this is false.
      externalProviderConfigured: externalProviderEnabled(),
    });
  } catch (error) {
    console.error("GET /api/projects/[id] error:", error);
    return NextResponse.json({ error: "Error cargando detalle del proyecto." }, { status: 500 });
  }
}

const patchProjectSchema = z.object({
  allowExternalProvider: z.boolean(),
});

/**
 * The per-project switch for the external provider. It never replaces the
 * machine opt-in: with `GEMINI_API_KEY` or `REPAIR_ALLOW_EXTERNAL_PROVIDER`
 * missing, turning it on does nothing and the router stays local.
 */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = Number(id);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      return NextResponse.json({ error: "ID de proyecto inválido." }, { status: 400 });
    }
    const parsed = patchProjectSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Se esperaba { allowExternalProvider: boolean }." },
        { status: 400 }
      );
    }
    const [updated] = await db
      .update(projects)
      .set({ allowExternalProvider: parsed.data.allowExternalProvider })
      .where(eq(projects.id, projectId))
      .returning();
    if (!updated) {
      return NextResponse.json({ error: "Proyecto no encontrado." }, { status: 404 });
    }
    return NextResponse.json({ project: updated });
  } catch (error) {
    console.error("PATCH /api/projects/[id] error:", error);
    return NextResponse.json({ error: "No se pudo actualizar el proyecto." }, { status: 500 });
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = Number(id);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      return NextResponse.json({ error: "ID inválido." }, { status: 400 });
    }
    const [deleted] = await db.delete(projects).where(eq(projects.id, projectId)).returning();
    if (!deleted) {
      return NextResponse.json({ error: "Proyecto no encontrado." }, { status: 404 });
    }
    // Its sandbox is a git worktree of the audited repo left under storage/:
    // without this the folder and its registration stayed forever. A failure
    // here is logged, never turned into a 500 for a row that is already gone.
    try {
      await removeSandbox({
        sandboxRoot: sandboxPathFor(defaultWorktreesRoot(), projectId),
        projectRoot: deleted.rootPath,
      });
    } catch (cleanupError) {
      console.error("DELETE /api/projects/[id] sandbox cleanup:", cleanupError);
    }
    return NextResponse.json({ deletedId: deleted.id });
  } catch (error) {
    console.error("DELETE /api/projects/[id] error:", error);
    return NextResponse.json({ error: "No se pudo eliminar el proyecto." }, { status: 500 });
  }
}
