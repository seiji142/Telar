import { NextResponse } from "next/server";
import { db } from "@/db";
import { projects } from "@/db/schema";
import { ensureSeeded } from "@/db/seed";
import { getSecurityOverview } from "@/lib/security/service";
import { guardFolderProject } from "@/lib/security/scope";
import { eq } from "drizzle-orm";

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
    const guard = guardFolderProject(project);
    if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
    const overview = await getSecurityOverview(projectId);
    return NextResponse.json(overview);
  } catch (error) {
    console.error("GET /api/projects/[id]/security error:", error);
    return NextResponse.json({ error: "Error cargando seguridad del proyecto." }, { status: 500 });
  }
}
