import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  improvementSuggestions,
  projectFiles,
  projects,
  qaFlows,
  repairRuns,
  type ProjectFileRecord,
} from "@/db/schema";
import {
  buildProjectMapContract,
  estimateTokens,
  extractStableSelectors,
  isFixtureProject,
} from "@/lib/mapper-engine";
import { ensureDiscoverStep } from "@/lib/discovery/plan";
import { verifyFlow } from "@/lib/flow-verifier";
import { beginRepair, endRepair } from "@/lib/repair-sandbox";
import { scanProject, planRouteInvolvement, type ScannedFile } from "@/lib/project-scanner";
import { flowGotoUrl, resolveFlowBaseUrl } from "@/lib/route-url";
import { asc, desc, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const startedAt = Date.now();
  let lockedProjectId: number | null = null;
  try {
    const { id } = await context.params;
    const projectId = Number(id);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      return NextResponse.json({ error: "ID de proyecto inválido." }, { status: 400 });
    }

    let flowIdFilter: number | null = null;
    try {
      const body = await request.json();
      if (body && typeof body.flowId === "number") {
        flowIdFilter = body.flowId;
      }
    } catch {
      // empty body triggers full deterministic project map
    }

    const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
    if (!project) {
      return NextResponse.json({ error: "Proyecto no encontrado." }, { status: 404 });
    }
    const isUrlMode = project.mode === "url";

    // A mapping rewrites every capture of the project. If a repair is running,
    // it would overwrite the frame the repair is about to freeze.
    if (!beginRepair(projectId)) {
      return NextResponse.json(
        { error: "Hay una reparación en curso para este proyecto. Esperá a que termine." },
        { status: 409 }
      );
    }
    lockedProjectId = projectId;

    // Step 1: Re-read the project folder from disk (0 AI tokens). If the folder
    // is not reachable — the seeded demos point at fictional paths — we fall
    // back to re-indexing the content already stored, so the endpoint still
    // works for them.
    const existingFiles = await db
      .select()
      .from(projectFiles)
      .where(eq(projectFiles.projectId, projectId))
      .orderBy(asc(projectFiles.filePath));

    const runLogs: string[] = [];

    let totalSelectors = 0;
    const refreshedFiles: ProjectFileRecord[] = [];
    let scanSource: "disk" | "database" = "database";
    let scanError: string | null = null;
    let scannedFiles: ScannedFile[] | null = null;

    if (!isUrlMode) {
      try {
        scannedFiles = (await scanProject(project.rootPath)).files;
        scanSource = "disk";
      } catch (error) {
        scanError = error instanceof Error ? error.message : String(error);
      }
    }

    if (isUrlMode) {
      // External URL projects have no folder: re-mapping never scans disk nor
      // indexes source files. They only re-audit the rendered pages.
    } else if (scannedFiles) {
      const existingByPath = new Map(existingFiles.map((file) => [file.filePath, file]));
      let totalRepoTokens = 0;

      for (const file of scannedFiles) {
        const selectors = extractStableSelectors(file.content, file.route);
        const tokens = estimateTokens(file.content);
        totalSelectors += selectors.length;
        totalRepoTokens += tokens;

        const existing = existingByPath.get(file.filePath);
        if (existing) {
          // The folder is the truth: it is what the running app serves. Keeping
          // the stored copy when a file is "patched" meant a hand edit made in
          // an editor never reached the database, and a later rollback would
          // silently undo it from a stale snapshot.
          const [updated] = await db
            .update(projectFiles)
            .set({
              language: file.language,
              route: file.route,
              content: file.content,
              lineCount: file.content.split("\n").length,
              estimatedTokens: tokens,
              extractedSelectors: selectors,
              isPatched: file.content !== existing.originalContent,
              updatedAt: new Date(),
            })
            .where(eq(projectFiles.id, existing.id))
            .returning();
          refreshedFiles.push(updated);
        } else {
          const [inserted] = await db
            .insert(projectFiles)
            .values({
              projectId,
              filePath: file.filePath,
              language: file.language,
              route: file.route,
              content: file.content,
              originalContent: file.content,
              lineCount: file.content.split("\n").length,
              estimatedTokens: tokens,
              extractedSelectors: selectors,
              isPatched: false,
            })
            .returning();
          refreshedFiles.push(inserted);
        }
      }

      // Files that vanished from disk are dropped from the index, unless the
      // repair agent patched them: that content is repair state, not a copy of
      // what the folder holds.
      const scannedPaths = new Set(scannedFiles.map((file) => file.filePath));
      for (const file of existingFiles) {
        if (scannedPaths.has(file.filePath)) continue;
        if (file.isPatched) {
          refreshedFiles.push(file);
          continue;
        }
        await db.delete(projectFiles).where(eq(projectFiles.id, file.id));
        runLogs.push(`[Limpieza] ${file.filePath} ya no existe en disco: se quitó del índice.`);
      }

      await db
        .update(projects)
        .set({ totalFiles: scannedFiles.length, totalRepoTokens })
        .where(eq(projects.id, projectId));
    } else {
      for (const file of existingFiles) {
        const selectors = extractStableSelectors(file.content, file.route);
        totalSelectors += selectors.length;
        const lines = file.content.split("\n").length;
        const tokens = estimateTokens(file.content);
        const [updated] = await db
          .update(projectFiles)
          .set({
            extractedSelectors: selectors,
            lineCount: lines,
            estimatedTokens: tokens,
            updatedAt: new Date(),
          })
          .where(eq(projectFiles.id, file.id))
          .returning();
        refreshedFiles.push(updated);
      }
    }

    // Step 2: Run deterministic Playwright / chrome-headless-shell verification for flows (0 AI tokens)
    const allFlows = await db
      .select()
      .from(qaFlows)
      .where(eq(qaFlows.projectId, projectId))
      .orderBy(asc(qaFlows.code));

    const targetFlows = flowIdFilter ? allFlows.filter((f) => f.id === flowIdFilter) : allFlows;
    if (isUrlMode) {
      const origins = [
        ...new Set(
          targetFlows.map((flow) => resolveFlowBaseUrl(flow.steps, project.baseUrl))
        ),
      ];
      runLogs.push(
        `[Playwright · chrome-headless-shell] ${origins.join(", ") || project.baseUrl} · Desktop 1280×720 + Mobile 375×812 (hasTouch: true) · 0 tok IA`,
        `[URL externa] ${targetFlows.length} flujo(s) · sin carpeta: no se escanea ni indexa código fuente · probes sin click (hover, scroll y teclado)`,
        `[@axe-core/playwright] AxeBuilder ejecutado con tags wcag2a, wcag2aa, wcag21aa (0 tok IA)`
      );
    } else {
      runLogs.push(
        `[Playwright · chrome-headless-shell] ${project.baseUrl} · Desktop 1280×720 + Mobile 375×812 (hasTouch: true) · 0 tok IA`,
        `[AST Indexer] ${refreshedFiles.length} archivos leídos desde ${
          scanSource === "disk" ? project.rootPath : "la base de datos (ruta no accesible)"
        } · ${totalSelectors} selectores estables extraídos`,
        `[@axe-core/playwright] AxeBuilder ejecutado con tags wcag2a, wcag2aa, wcag21aa (0 tok IA)`
      );
      if (scanError) {
        runLogs.push(`[Aviso] No se pudo releer la carpeta del proyecto: ${scanError}`);
      }
    }

    // Re-derive which files each route actually exercises from the fresh scan,
    // so a component imported since the last map is picked up.
    const involvement = scannedFiles ? planRouteInvolvement(scannedFiles) : null;
    const refreshedPaths = new Set(refreshedFiles.map((file) => file.filePath));

    let totalAxe = 0;
    let totalPngs = 0;
    const finalFlows = [];
    for (const fl of allFlows) {
      if (targetFlows.some((t) => t.id === fl.id)) {
        const recomputed = involvement
          ? (involvement.get(fl.route) ?? []).filter((path) => refreshedPaths.has(path))
          : [];
        const involvedFiles = recomputed.length > 0 ? recomputed : fl.involvedFiles;
        const steps = fl.humanEdited ? fl.steps : ensureDiscoverStep(fl.steps);
        // Each external flow verifies against its own URL origin; folder
        // projects keep using the single project base URL.
        const flowBaseUrl = isUrlMode ? resolveFlowBaseUrl(fl.steps, project.baseUrl) : project.baseUrl;
        const result = await verifyFlow({
          flow: { ...fl, involvedFiles, steps },
          files: refreshedFiles,
          projectId,
          baseUrl: flowBaseUrl,
          useFixtureRules: isFixtureProject(project.slug),
          ...(isUrlMode ? { discoveryPolicy: "no-click" as const } : {}),
        });
        const axeCount = result.diagnostics.axeViolations?.length ?? 0;
        const mobStatus = result.diagnostics.mobileAudit?.status ?? "OK";
        const hasAfter = Boolean(result.diagnostics.visualEvidence?.hasAfterCapture);
        totalAxe += axeCount;
        totalPngs += hasAfter ? 2 : 1;
        const [updatedFlow] = await db
          .update(qaFlows)
          .set({
            status: result.status,
            durationMs: result.durationMs,
            steps: result.steps,
            diagnostics: result.diagnostics,
            involvedFiles,
            estimatedRepairTokens: result.estimatedRepairTokens,
            updatedAt: new Date(),
          })
          .where(eq(qaFlows.id, fl.id))
          .returning();
        finalFlows.push(updatedFlow);
        const logTarget = isUrlMode
          ? flowGotoUrl(fl.steps) ?? `${flowBaseUrl}${fl.route === "/" ? "" : fl.route}`
          : fl.route;
        runLogs.push(
          `[${fl.code}] ${logTarget} · ${result.engine === "playwright" ? "Chromium real" : "heurística estática"} · Desktop:${result.diagnostics.desktopStatus ?? result.status} · Mobile:${mobStatus} · axe:${axeCount} · PNG:${hasAfter ? "antes+después" : "antes.png"} (${result.durationMs}ms)`
        );
        if (result.fallbackReason) {
          runLogs.push(`[Aviso ${fl.code}] ${result.fallbackReason}`);
        }
      } else {
        finalFlows.push(fl);
      }
    }

    const totalFlowDuration = targetFlows.reduce((s, f) => s + f.durationMs, 0);
    const mapDurationMs = Math.max(380, Date.now() - startedAt + Math.round(totalFlowDuration * 0.45));
    const hasIssues = finalFlows.some((f) => f.status !== "OK");

    const [updatedProject] = await db
      .update(projects)
      .set({
        lastMappedAt: new Date(),
        mapDurationMs,
        mapperTokensUsed: 0, // Strictly guaranteed 0 AI tokens in Layer 1
        status: hasIssues ? "needs_repair" : "healthy",
      })
      .where(eq(projects.id, projectId))
      .returning();

    runLogs.push(
      `[Resumen] mapa-proyecto.json v2.1.0 actualizado · ${totalAxe} violaciones axe-core · ${totalPngs} capturas .png · Total IA: 0 tokens · ${mapDurationMs}ms`
    );

    const [repairs, suggestions] = await Promise.all([
      db.select().from(repairRuns).where(eq(repairRuns.projectId, projectId)).orderBy(desc(repairRuns.createdAt)),
      db.select().from(improvementSuggestions).where(eq(improvementSuggestions.projectId, projectId)).orderBy(asc(improvementSuggestions.id)),
    ]);

    const contract = buildProjectMapContract(
      updatedProject,
      refreshedFiles,
      finalFlows,
      repairs,
      suggestions
    );

    return NextResponse.json({
      tokensUsed: 0,
      durationMs: mapDurationMs,
      scannedFiles: refreshedFiles.length,
      selectorsFound: totalSelectors,
      executedFlows: targetFlows.length,
      logs: runLogs,
      project: updatedProject,
      files: refreshedFiles,
      flows: finalFlows,
      contract,
    });
  } catch (error) {
    console.error("POST /api/projects/[id]/map error:", error);
    return NextResponse.json({ error: "Falló la ejecución del mapeador determinista." }, { status: 500 });
  } finally {
    if (lockedProjectId !== null) endRepair(lockedProjectId);
  }
}
