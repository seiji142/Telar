import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { projectFiles, projects, qaFlows, type SecurityModule } from "@/db/schema";
import { beginRepair, endRepair } from "@/lib/repair-sandbox";
import {
  executeAndPersistScan,
  getSecurityOverview,
  recordRejectedScan,
} from "@/lib/security/service";
import {
  guardFolderProject,
  guardSecurityScan,
  checkLoopbackResolution,
  isCrossSiteRequest,
} from "@/lib/security/scope";

export const dynamic = "force-dynamic";

const VALID_MODULES: readonly SecurityModule[] = ["sast", "passive", "xss", "deps", "engines"];

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  let lockedProjectId: number | null = null;
  try {
    if (
      isCrossSiteRequest({
        requestUrl: request.url,
        origin: request.headers.get("origin"),
        secFetchSite: request.headers.get("sec-fetch-site"),
        host: request.headers.get("host"),
      })
    ) {
      return NextResponse.json({ error: "Origen no permitido para escanear." }, { status: 403 });
    }
    const { id } = await context.params;
    const projectId = Number(id);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      return NextResponse.json({ error: "ID de proyecto inválido." }, { status: 400 });
    }
    const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
    if (!project) {
      return NextResponse.json({ error: "Proyecto no encontrado." }, { status: 404 });
    }
    const modeGuard = guardFolderProject(project);
    if (!modeGuard.ok) return NextResponse.json({ error: modeGuard.error }, { status: modeGuard.status });

    const raw = (await request.json().catch(() => null)) as
      | { modules?: unknown; authorized?: unknown }
      | null;
    const authorized = raw?.authorized === true;
    let requestedModules: SecurityModule[] | undefined;
    if (raw && raw.modules !== undefined) {
      if (
        !Array.isArray(raw.modules) ||
        raw.modules.length === 0 ||
        raw.modules.some(
          (item) => typeof item !== "string" || !VALID_MODULES.includes(item as SecurityModule)
        )
      ) {
        const reason = "Módulo de seguridad inválido. Permitidos: sast, passive, xss, deps, engines.";
        await recordRejectedScan({ projectId, modules: [], reason }).catch(() => undefined);
        return NextResponse.json({ error: reason, code: "invalid-modules" }, { status: 400 });
      }
      requestedModules = [...new Set(raw.modules as SecurityModule[])];
    }
    const guard = guardSecurityScan({
      projectMode: project.mode,
      baseUrl: project.baseUrl,
      authorized,
      modules: requestedModules,
    });
    if (!guard.ok) {
      await recordRejectedScan({
        projectId,
        modules: requestedModules ?? [],
        reason: guard.error,
      }).catch(() => undefined);
      return NextResponse.json({ error: guard.error, code: guard.code }, { status: 400 });
    }
    const resolved = await checkLoopbackResolution(project.baseUrl);
    if (!resolved.ok) {
      await recordRejectedScan({
        projectId,
        modules: requestedModules ?? [],
        reason: resolved.reason,
      }).catch(() => undefined);
      return NextResponse.json({ error: resolved.reason, code: "non-loopback" }, { status: 400 });
    }

    if (!beginRepair(project.id)) {
      return NextResponse.json(
        { error: "Ya hay un escaneo, mapeo o reparación en curso para este proyecto. Esperá a que termine." },
        { status: 409 }
      );
    }
    lockedProjectId = project.id;

    const [files, flows] = await Promise.all([
      db.select().from(projectFiles).where(eq(projectFiles.projectId, project.id)).orderBy(asc(projectFiles.filePath)),
      db.select().from(qaFlows).where(eq(qaFlows.projectId, project.id)).orderBy(asc(qaFlows.code)),
    ]);
    const executed = await executeAndPersistScan({
      project,
      files,
      flows,
      modules: guard.modules,
    });
    const overview = await getSecurityOverview(project.id);
    return NextResponse.json({
      scan: executed.scan,
      scans: overview.scans,
      findings: overview.findings,
      patchRuns: overview.patchRuns,
      created: executed.created,
      updated: executed.updated,
      resolved: executed.resolved,
      summary: executed.result.summary,
      resultStatus: executed.result.status,
    });
  } catch (error) {
    console.error("POST /api/projects/[id]/security/scan error:", error);
    return NextResponse.json({ error: "Error ejecutando el escaneo de seguridad." }, { status: 500 });
  } finally {
    if (lockedProjectId !== null) endRepair(lockedProjectId);
  }
}
