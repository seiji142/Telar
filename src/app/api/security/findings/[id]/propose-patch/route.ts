import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { projects, securityFindings } from "@/db/schema";
import { beginRepair, endRepair } from "@/lib/repair-sandbox";
import { proposeFindingPatch } from "@/lib/security/service";
import { guardFolderProject, isCrossSiteRequest } from "@/lib/security/scope";

export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  let lockedProjectId: number | null = null;
  try {
    if (
      isCrossSiteRequest({
        requestUrl: _request.url,
        origin: _request.headers.get("origin"),
        secFetchSite: _request.headers.get("sec-fetch-site"),
        host: _request.headers.get("host"),
      })
    ) {
      return NextResponse.json({ error: "Origen no permitido." }, { status: 403 });
    }
    const { id } = await context.params;
    const findingId = Number(id);
    if (!Number.isInteger(findingId) || findingId <= 0) {
      return NextResponse.json({ error: "ID de hallazgo inválido." }, { status: 400 });
    }
    const [finding] = await db.select().from(securityFindings).where(eq(securityFindings.id, findingId));
    if (!finding) return NextResponse.json({ error: "Hallazgo no encontrado." }, { status: 404 });
    const [project] = await db.select().from(projects).where(eq(projects.id, finding.projectId));
    const guard = guardFolderProject(project);
    if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });

    if (!beginRepair(finding.projectId)) {
      return NextResponse.json(
        { error: "Ya hay una operación en curso para este proyecto. Esperá a que termine." },
        { status: 409 }
      );
    }
    lockedProjectId = finding.projectId;
    const result = await proposeFindingPatch({ findingId });
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    if (!result.proposed) {
      return NextResponse.json(
        { error: result.error ?? "El parche fue rechazado por el gate.", patchRun: result.patchRun },
        { status: 422 }
      );
    }
    return NextResponse.json({ patchRun: result.patchRun });
  } catch (error) {
    console.error("POST /api/security/findings/[id]/propose-patch error:", error);
    return NextResponse.json({ error: "Error proponiendo el parche de seguridad." }, { status: 500 });
  } finally {
    if (lockedProjectId !== null) endRepair(lockedProjectId);
  }
}
