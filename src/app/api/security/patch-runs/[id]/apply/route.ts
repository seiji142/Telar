import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { projects, securityPatchRuns } from "@/db/schema";
import { beginRepair, endRepair } from "@/lib/repair-sandbox";
import { applyPatchRun } from "@/lib/security/service";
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
    const patchRunId = Number(id);
    if (!Number.isInteger(patchRunId) || patchRunId <= 0) {
      return NextResponse.json({ error: "ID de patch run inválido." }, { status: 400 });
    }
    const [run] = await db.select().from(securityPatchRuns).where(eq(securityPatchRuns.id, patchRunId));
    if (!run) return NextResponse.json({ error: "Patch run no encontrado." }, { status: 404 });
    const [project] = await db.select().from(projects).where(eq(projects.id, run.projectId));
    const guard = guardFolderProject(project);
    if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });

    if (!beginRepair(run.projectId)) {
      return NextResponse.json(
        { error: "Ya hay una operación en curso para este proyecto. Esperá a que termine." },
        { status: 409 }
      );
    }
    lockedProjectId = run.projectId;
    const result = await applyPatchRun({ patchRunId });
    if (!result.ok) {
      return NextResponse.json(
        {
          error: result.error,
          ...(result.patchRun ? { patchRun: result.patchRun } : {}),
          ...(result.verification ? { verification: result.verification } : {}),
        },
        { status: result.status }
      );
    }
    return NextResponse.json({
      patchRun: result.patchRun,
      scan: result.scan,
      findings: result.findings,
      verification: result.verification,
    });
  } catch (error) {
    console.error("POST /api/security/patch-runs/[id]/apply error:", error);
    return NextResponse.json({ error: "Error aplicando el parche de seguridad." }, { status: 500 });
  } finally {
    if (lockedProjectId !== null) endRepair(lockedProjectId);
  }
}
