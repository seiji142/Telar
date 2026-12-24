import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  projectFiles,
  projects,
  qaFlows,
  securityFindings,
  securityKnowledge,
  securityPatchRuns,
  securityScans,
  type ProjectFileRecord,
  type ProjectRecord,
  type QaFlowRecord,
  type SecurityFindingDraft,
  type SecurityFindingRecord,
  type SecurityModule,
  type SecurityPatchRunRecord,
  type SecurityScanRecord,
  type SecurityScanSummary,
} from "@/db/schema";
import { estimateTokens, extractStableSelectors } from "@/lib/mapper-engine";
import { flowGotoUrl } from "@/lib/route-url";
import {
  findActiveProposedRun,
  moduleOfKind,
  newCriticalOrHigh,
  planFindingMerge,
  reopenedFindingKeys,
  targetFindingResolved,
} from "@/lib/security/dedupe";
import { withKnowledge } from "@/lib/security/knowledge";
import { ensureSecurityKnowledgeSeeded } from "@/db/seed";
import { applySecurityPatchToDisk, proposeSecurityPatch } from "@/lib/security/patch-pipeline";
import { runSecurityScan, type SecurityScanResult } from "@/lib/security/scan";
import { defaultWorktreesRoot, sandboxPathFor } from "@/lib/repair-sandbox";
import { readProjectFile, writeProjectFile } from "@/lib/project-writer";
import { hasRegression, reverifyFileFlows, type FlowVerdict } from "@/lib/reverify";
import {
  SECURITY_FOLDER_ONLY_MESSAGE,
  SECURITY_DEFAULT_LIMITS,
  guardFolderProject,
} from "@/lib/security/scope";
import path from "node:path";
import { findingsDirectory } from "@/lib/screens";

function normalizeEol(value: string): string {
  return value.replace(/\r\n/g, "\n");
}

export interface PublicPatchRun extends Omit<SecurityPatchRunRecord, "patches"> {
  patches: Array<{
    filePath: string;
    searchBlock: string;
    replaceBlock: string;
    linesAdded: number;
    linesRemoved: number;
    explanation: string;
    gate?: unknown;
  }>;
}

export function toPublicPatchRun(run: SecurityPatchRunRecord): PublicPatchRun {
  return {
    ...run,
    patches: (run.patches ?? []).map((patch) => ({
      filePath: patch.filePath,
      searchBlock: patch.searchBlock,
      replaceBlock: patch.replaceBlock,
      linesAdded: patch.linesAdded,
      linesRemoved: patch.linesRemoved,
      explanation: patch.explanation,
      gate: patch.gate,
    })),
  };
}

export async function getSecurityOverview(projectId: number): Promise<{
  latestScan: SecurityScanRecord | null;
  scans: SecurityScanRecord[];
  findings: SecurityFindingRecord[];
  patchRuns: PublicPatchRun[];
}> {
  const [scans, findings, patchRuns] = await Promise.all([
    db
      .select()
      .from(securityScans)
      .where(eq(securityScans.projectId, projectId))
      .orderBy(desc(securityScans.id)),
    db
      .select()
      .from(securityFindings)
      .where(eq(securityFindings.projectId, projectId))
      .orderBy(asc(securityFindings.id)),
    db
      .select()
      .from(securityPatchRuns)
      .where(eq(securityPatchRuns.projectId, projectId))
      .orderBy(desc(securityPatchRuns.id)),
  ]);
  return {
    latestScan: scans[0] ?? null,
    scans,
    findings,
    patchRuns: patchRuns.map(toPublicPatchRun),
  };
}

export async function recordRejectedScan(input: {
  projectId: number;
  modules?: SecurityModule[];
  reason: string;
}): Promise<SecurityScanRecord> {
  const summary: SecurityScanSummary = {
    moduleStatus: {},
    skippedModules: {},
    limits: {
      maxRequests: SECURITY_DEFAULT_LIMITS.maxRequests,
      maxDurationMs: SECURITY_DEFAULT_LIMITS.maxDurationMs,
      requestTimeoutMs: SECURITY_DEFAULT_LIMITS.requestTimeoutMs,
    },
    requestsUsed: 0,
    durationMs: 0,
    reason: input.reason,
    counts: { critico: 0, alto: 0, medio: 0, bajo: 0 },
    totalFindings: 0,
  };
  const [row] = await db
    .insert(securityScans)
    .values({
      projectId: input.projectId,
      status: "rejected",
      modules: input.modules ?? [],
      requestsUsed: 0,
      durationMs: 0,
      summary,
    })
    .returning();
  return row;
}

export async function persistSecurityScanResult(input: {
  projectId: number;
  result: SecurityScanResult;
}): Promise<{
  scan: SecurityScanRecord;
  created: number;
  updated: number;
  resolved: number;
  findings: SecurityFindingRecord[];
}> {
  const { projectId, result } = input;
  const [scan] = await db
    .insert(securityScans)
    .values({
      projectId,
      status: result.status,
      modules: result.modules,
      requestsUsed: result.requestsUsed,
      durationMs: result.durationMs,
      summary: result.summary,
    })
    .returning();

  const existing = await db
    .select()
    .from(securityFindings)
    .where(eq(securityFindings.projectId, projectId));
  const plan = planFindingMerge(existing, result.findings, result.summary.moduleStatus ?? {});

  for (const draft of plan.inserts) {
    await db
      .insert(securityFindings)
      .values({
        projectId,
        scanId: scan.id,
        code: draft.code,
        kind: draft.kind,
        severity: draft.severity,
        confidence: draft.confidence,
        title: draft.title,
        rationale: draft.rationale,
        remediation: draft.remediation,
        filePath: draft.filePath ?? null,
        line: draft.line ?? null,
        route: draft.route ?? null,
        findingKey: draft.findingKey,
        evidence: draft.evidence,
        status: "pending",
      })
      .onConflictDoNothing({ target: [securityFindings.projectId, securityFindings.findingKey] });
  }

  for (const update of plan.updates) {
    await db
      .update(securityFindings)
      .set({
        scanId: scan.id,
        code: update.draft.code,
        kind: update.draft.kind,
        severity: update.draft.severity,
        confidence: update.draft.confidence,
        title: update.draft.title,
        rationale: update.draft.rationale,
        remediation: update.draft.remediation,
        filePath: update.draft.filePath ?? null,
        line: update.draft.line ?? null,
        route: update.draft.route ?? null,
        evidence: update.draft.evidence,
        updatedAt: new Date(),
      })
      .where(eq(securityFindings.id, update.id));
  }

  for (const id of plan.resolveIds) {
    await db
      .update(securityFindings)
      .set({ status: "resolved", updatedAt: new Date() })
      .where(eq(securityFindings.id, id));
  }

  const fresh = await db
    .select()
    .from(securityFindings)
    .where(eq(securityFindings.projectId, projectId))
    .orderBy(asc(securityFindings.id));
  return {
    scan,
    created: plan.inserts.length,
    updated: plan.updates.length,
    resolved: plan.resolveIds.length,
    findings: fresh,
  };
}

function modulesForLocalRescan(rows: Array<{ modules: SecurityModule[] } | undefined>): SecurityModule[] {
  const saved: SecurityModule[] =
    rows[0]?.modules?.length ? rows[0].modules : ["sast", "passive", "xss"];
  const local = saved.filter((module) => module !== "deps" && module !== "engines");
  return local.length > 0 ? local : ["sast", "passive", "xss"];
}

export function xssRoutesFromFlows(flows: Pick<QaFlowRecord, "route" | "steps">[]) {
  const seen = new Set<string>();
  const routes: Array<{ route: string; url?: string | null }> = [];
  for (const flow of flows) {
    const route = flow.route?.trim();
    if (!route || route.startsWith("http")) continue;
    const goto = flowGotoUrl(flow.steps);
    const key = `${route}|${goto ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    routes.push({ route, url: goto });
  }
  return routes;
}

async function loadSecurityKnowledgeMap(): Promise<Map<string, string>> {
  await ensureSecurityKnowledgeSeeded();
  const rows = await db
    .select({
      key: securityKnowledge.key,
      plainDescription: securityKnowledge.plainDescription,
    })
    .from(securityKnowledge)
    .where(eq(securityKnowledge.isActive, true));
  return new Map(rows.map((row) => [row.key, row.plainDescription]));
}

export async function executeAndPersistScan(input: {
  project: ProjectRecord;
  files: ProjectFileRecord[];
  flows: Pick<QaFlowRecord, "route" | "steps">[];
  modules: SecurityModule[];
}): Promise<{
  result: SecurityScanResult;
  scan: SecurityScanRecord;
  created: number;
  updated: number;
  resolved: number;
  findings: SecurityFindingRecord[];
}> {
  const rawResult = await runSecurityScan({
    project: input.project,
    files: input.files,
    routes: xssRoutesFromFlows(input.flows),
    modules: input.modules,
    authorized: true,
    captureDir: path.join(findingsDirectory(input.project.id), "security"),
    limits: {
      maxRequests: SECURITY_DEFAULT_LIMITS.maxRequests,
      maxDurationMs: SECURITY_DEFAULT_LIMITS.maxDurationMs,
      requestTimeoutMs: SECURITY_DEFAULT_LIMITS.requestTimeoutMs,
    },
  });
  const knowledge = await loadSecurityKnowledgeMap();
  const result: SecurityScanResult = {
    ...rawResult,
    findings: withKnowledge(rawResult.findings, knowledge),
  };
  const persisted = await persistSecurityScanResult({ projectId: input.project.id, result });
  return { result, ...persisted };
}

export async function updateFindingStatus(input: {
  findingId: number;
  action: "dismiss" | "restore";
}): Promise<
  | { ok: true; finding: SecurityFindingRecord }
  | { ok: false; status: number; error: string }
> {
  const [finding] = await db.select().from(securityFindings).where(eq(securityFindings.id, input.findingId));
  if (!finding) return { ok: false, status: 404, error: "Hallazgo no encontrado." };
  const [project] = await db.select().from(projects).where(eq(projects.id, finding.projectId));
  const guard = guardFolderProject(project);
  if (!guard.ok) return { ok: false, status: guard.status, error: guard.error };
  const status = input.action === "dismiss" ? "dismissed" : "pending";
  const [updated] = await db
    .update(securityFindings)
    .set({ status, updatedAt: new Date() })
    .where(eq(securityFindings.id, finding.id))
    .returning();
  return { ok: true, finding: updated };
}

export async function proposeFindingPatch(input: {
  findingId: number;
}): Promise<
  | { ok: true; patchRun: PublicPatchRun; proposed: boolean; error?: string }
  | { ok: false; status: number; error: string }
> {
  const [finding] = await db.select().from(securityFindings).where(eq(securityFindings.id, input.findingId));
  if (!finding) return { ok: false, status: 404, error: "Hallazgo no encontrado." };
  const [project] = await db.select().from(projects).where(eq(projects.id, finding.projectId));
  const guard = guardFolderProject(project);
  if (!guard.ok) return { ok: false, status: guard.status, error: guard.error };
  if (finding.kind.startsWith("deps") || finding.kind.startsWith("engine")) {
    return {
      ok: false,
      status: 409,
      error:
        "Los hallazgos de dependencias y motores locales externos son solo diagnóstico en este slice; Proponer parche está deshabilitado.",
    };
  }
  if (!finding.filePath || !finding.line) {
    return {
      ok: false,
      status: 409,
      error: "El hallazgo no tiene archivo:línea resoluble; Proponer parche está deshabilitado.",
    };
  }
  const [file] = await db
    .select()
    .from(projectFiles)
    .where(and(eq(projectFiles.projectId, finding.projectId), eq(projectFiles.filePath, finding.filePath)));
  if (!file) {
    return { ok: false, status: 409, error: `El archivo ${finding.filePath} no está indexado; no se puede proponer parche.` };
  }
  // The folder is the truth: if the human edited the file after mapping, the
  // proposal must target those bytes, not a stale database copy.
  const diskContent = await readProjectFile(project.rootPath, finding.filePath);
  if (diskContent === null) {
    return {
      ok: false,
      status: 409,
      error: `El archivo ${finding.filePath} no existe en la carpeta del proyecto; no se puede proponer parche.`,
    };
  }
  const existingRuns = await db
    .select()
    .from(securityPatchRuns)
    .where(
      and(
        eq(securityPatchRuns.projectId, finding.projectId),
        eq(securityPatchRuns.findingId, finding.id)
      )
    );
  const activeProposal = findActiveProposedRun(existingRuns, finding.id);
  if (finding.status === "patched" && !activeProposal) {
    return {
      ok: false,
      status: 409,
      error: "El hallazgo ya está aplicado; revertí el parche antes de proponer otro.",
    };
  }
  const result = await proposeSecurityPatch({
    project,
    finding,
    file: { filePath: file.filePath, content: diskContent },
    sandboxRoot: sandboxPathFor(defaultWorktreesRoot(), project.id),
  });
  if (activeProposal) {
    const [updated] = await db
      .update(securityPatchRuns)
      .set({
        status: result.status,
        provider: result.provider,
        model: result.model,
        gate: result.gate,
        patches: result.patches,
        diff: result.diff,
        tokens: result.tokens,
        summary: result.summary,
        updatedAt: new Date(),
      })
      .where(eq(securityPatchRuns.id, activeProposal.id))
      .returning();
    return {
      ok: true,
      patchRun: toPublicPatchRun(updated),
      proposed: result.ok,
      ...(result.ok ? {} : { error: result.summary }),
    };
  }
  const [run] = await db
    .insert(securityPatchRuns)
    .values({
      findingId: finding.id,
      projectId: finding.projectId,
      status: result.status,
      provider: result.provider,
      model: result.model,
      gate: result.gate,
      patches: result.patches,
      diff: result.diff,
      tokens: result.tokens,
      summary: result.summary,
    })
    .returning();
  return {
    ok: true,
    patchRun: toPublicPatchRun(run),
    proposed: result.ok,
    ...(result.ok ? {} : { error: result.summary }),
  };
}

export interface ApplyVerification {
  targetResolved: boolean;
  moduleStatus: string;
  newCriticalOrHigh: Array<{ findingKey: string; severity: string; title: string }>;
  flowRegression: boolean;
  flowVerdicts: FlowVerdict[];
}

export async function applyPatchRun(input: {
  patchRunId: number;
}): Promise<
  | {
      ok: true;
      patchRun: PublicPatchRun;
      scan: SecurityScanRecord;
      findings: SecurityFindingRecord[];
      verification: ApplyVerification;
    }
  | { ok: false; status: number; error: string; patchRun?: PublicPatchRun; verification?: ApplyVerification }
> {
  const [run] = await db.select().from(securityPatchRuns).where(eq(securityPatchRuns.id, input.patchRunId));
  if (!run) return { ok: false, status: 404, error: "Patch run no encontrado." };
  const [finding] = await db.select().from(securityFindings).where(eq(securityFindings.id, run.findingId));
  if (!finding) return { ok: false, status: 404, error: "Hallazgo no encontrado." };
  const [project] = await db.select().from(projects).where(eq(projects.id, run.projectId));
  const guard = guardFolderProject(project);
  if (!guard.ok) return { ok: false, status: guard.status, error: guard.error };
  if (run.status !== "proposed") {
    return { ok: false, status: 409, error: `El patch run está en estado ${run.status}; solo se aplica uno propuesto.` };
  }
  const patch = run.patches?.[0];
  if (!patch) return { ok: false, status: 409, error: "El patch run no contiene parche." };
  const [file] = await db
    .select()
    .from(projectFiles)
    .where(and(eq(projectFiles.projectId, project.id), eq(projectFiles.filePath, patch.filePath)));
  if (!file) return { ok: false, status: 409, error: "El archivo ya no está indexado." };
  const diskCurrent = await readProjectFile(project.rootPath, patch.filePath);
  if (diskCurrent === null) {
    return { ok: false, status: 409, error: `El archivo ${patch.filePath} ya no existe en la carpeta del proyecto.` };
  }
  if (normalizeEol(diskCurrent) !== normalizeEol(patch.beforeContent)) {
    return {
      ok: false,
      status: 409,
      error: "El archivo cambió desde que se propuso el parche; volvé a proponerlo.",
    };
  }

  const previousFindings = await db
    .select()
    .from(securityFindings)
    .where(eq(securityFindings.projectId, project.id));
  const previousKeys = new Set(previousFindings.map((row) => row.findingKey));

  const disk = await applySecurityPatchToDisk({
    projectRoot: project.rootPath,
    patch,
  });
  if (!disk.ok) {
    const [failedRun] = await db
      .update(securityPatchRuns)
      .set({ status: "failed", gate: disk.gate, summary: disk.summary, updatedAt: new Date() })
      .where(eq(securityPatchRuns.id, run.id))
      .returning();
    return { ok: false, status: 409, error: disk.summary, patchRun: toPublicPatchRun(failedRun) };
  }

  const afterContent = patch.afterContent;
  let promoted = true;
  let persistedScanId: number | null = null;
  let patchedFindingId: number | null = null;
  const revertPromotedFile = async () => {
    await writeProjectFile(project.rootPath, patch.filePath, patch.beforeContent);
    await db
      .update(projectFiles)
      .set({
        content: patch.beforeContent,
        lineCount: patch.beforeContent.split("\n").length,
        estimatedTokens: estimateTokens(patch.beforeContent),
        extractedSelectors: extractStableSelectors(patch.beforeContent, file.route),
        isPatched: patch.beforeContent !== file.originalContent,
        updatedAt: new Date(),
      })
      .where(eq(projectFiles.id, file.id));
  };

  try {
    await db
      .update(projectFiles)
      .set({
        content: afterContent,
        lineCount: afterContent.split("\n").length,
        estimatedTokens: estimateTokens(afterContent),
        extractedSelectors: extractStableSelectors(afterContent, file.route),
        isPatched: afterContent !== file.originalContent,
        updatedAt: new Date(),
      })
      .where(eq(projectFiles.id, file.id));
    const [freshFiles, flows, latestScanRows] = await Promise.all([
      db.select().from(projectFiles).where(eq(projectFiles.projectId, project.id)),
      db.select().from(qaFlows).where(eq(qaFlows.projectId, project.id)),
      db
        .select()
        .from(securityScans)
        .where(eq(securityScans.projectId, project.id))
        .orderBy(desc(securityScans.id))
        .limit(1),
    ]);
    const modules = modulesForLocalRescan(latestScanRows);
    const rawScanResult = await runSecurityScan({
      project,
      files: freshFiles,
      routes: xssRoutesFromFlows(flows),
      modules,
      authorized: true,
      captureDir: path.join(findingsDirectory(project.id), "security"),
    });
    const knowledge = await loadSecurityKnowledgeMap();
    const scanResult: SecurityScanResult = {
      ...rawScanResult,
      findings: withKnowledge(rawScanResult.findings, knowledge),
    };
    const targetModule = moduleOfKind(finding.kind);
    const moduleStatus = targetModule ? scanResult.summary.moduleStatus[targetModule] ?? "skipped" : "skipped";
    const targetResolved = moduleStatus === "ok" && targetFindingResolved(finding.findingKey, scanResult.findings);
    const newHigh = newCriticalOrHigh(scanResult.findings, previousKeys);

    let flowVerdicts: FlowVerdict[] = [];
    let flowRegression = false;
    const involvesFlows = flows.some((flow) => flow.involvedFiles.includes(patch.filePath));
    if (involvesFlows) {
      flowVerdicts = await reverifyFileFlows(project, patch.filePath);
      flowRegression = hasRegression(flowVerdicts);
    }

    const verification: ApplyVerification = {
      targetResolved,
      moduleStatus,
      newCriticalOrHigh: newHigh,
      flowRegression,
      flowVerdicts,
    };

    if (!targetResolved || newHigh.length > 0 || flowRegression) {
      await revertPromotedFile();
      if (involvesFlows) {
        await reverifyFileFlows(project, patch.filePath).catch(() => undefined);
      }
      const reasons: string[] = [];
      if (!targetResolved) {
        reasons.push(
          moduleStatus !== "ok"
            ? `el módulo ${targetModule ?? "objetivo"} no completó la verificación (${moduleStatus})`
            : "el hallazgo sigue apareciendo en el re-escaneo"
        );
      }
      if (newHigh.length > 0) {
        reasons.push(`aparecieron ${newHigh.length} hallazgo(s) crítico(s)/alto(s) nuevo(s)`);
      }
      if (flowRegression) reasons.push("un flujo mapeado empeoró de estado");
      const summary = `Aplicación revertida: ${reasons.join("; ")}.`;
      const [revertedRun] = await db
        .update(securityPatchRuns)
        .set({ status: "reverted", gate: disk.gate, summary, updatedAt: new Date() })
        .where(eq(securityPatchRuns.id, run.id))
        .returning();
      return {
        ok: false,
        status: 422,
        error: summary,
        patchRun: toPublicPatchRun(revertedRun),
        verification,
      };
    }

    const persisted = await persistSecurityScanResult({ projectId: project.id, result: scanResult });
    persistedScanId = persisted.scan.id;
    const summary = `${disk.summary} Re-escaneo: hallazgo resuelto en módulo ${targetModule ?? "?"} sin críticos/altos nuevos.`;
    const [appliedRun] = await db
      .update(securityPatchRuns)
      .set({
        status: "applied",
        gate: disk.gate,
        summary,
        updatedAt: new Date(),
      })
      .where(eq(securityPatchRuns.id, run.id))
      .returning();
    const [patchedFinding] = await db
      .update(securityFindings)
      .set({ status: "patched", scanId: persisted.scan.id, updatedAt: new Date() })
      .where(eq(securityFindings.id, finding.id))
      .returning();
    patchedFindingId = patchedFinding.id;
    const findingsAfter = persisted.findings.map((row) => (row.id === patchedFinding.id ? patchedFinding : row));

    return {
      ok: true,
      patchRun: toPublicPatchRun(appliedRun),
      scan: persisted.scan,
      findings: findingsAfter,
      verification,
    };
  } catch (error) {
    // Any failure after promotion must not leave the patched file on disk
    // while the run still looks proposed: restore the bytes and report it.
    let restored = false;
    if (promoted) {
      try {
        await revertPromotedFile();
        restored = true;
      } catch {
        restored = false;
      }
    }
    if (patchedFindingId !== null) {
      await db
        .update(securityFindings)
        .set({ status: finding.status, scanId: finding.scanId, updatedAt: new Date() })
        .where(eq(securityFindings.id, finding.id))
        .catch(() => undefined);
    }
    if (persistedScanId !== null) {
      await db.delete(securityScans).where(eq(securityScans.id, persistedScanId)).catch(() => undefined);
    }
    const message = error instanceof Error ? error.message : String(error);
    const summary = restored
      ? `Aplicación revertida por error en la verificación: ${message.slice(0, 200)}.`
      : `Error en la verificación y no se pudo restaurar automáticamente ${patch.filePath}; revisá el archivo manualmente: ${message.slice(0, 180)}.`;
    const [revertedRun] = await db
      .update(securityPatchRuns)
      .set({
        status: restored ? "reverted" : "failed",
        gate: disk.gate,
        summary,
        updatedAt: new Date(),
      })
      .where(eq(securityPatchRuns.id, run.id))
      .returning()
      .catch(() => []);
    return {
      ok: false,
      status: restored ? 500 : 409,
      error: summary,
      ...(revertedRun ? { patchRun: toPublicPatchRun(revertedRun) } : {}),
    };
  }
}

export async function rollbackPatchRun(input: {
  patchRunId: number;
}): Promise<
  | { ok: true; patchRun: PublicPatchRun; finding: SecurityFindingRecord }
  | { ok: false; status: number; error: string }
> {
  const [run] = await db.select().from(securityPatchRuns).where(eq(securityPatchRuns.id, input.patchRunId));
  if (!run) return { ok: false, status: 404, error: "Patch run no encontrado." };
  const [finding] = await db.select().from(securityFindings).where(eq(securityFindings.id, run.findingId));
  if (!finding) return { ok: false, status: 404, error: "Hallazgo no encontrado." };
  const [project] = await db.select().from(projects).where(eq(projects.id, run.projectId));
  const guard = guardFolderProject(project);
  if (!guard.ok) return { ok: false, status: guard.status, error: guard.error };
  if (run.status !== "applied") {
    return { ok: false, status: 409, error: `El patch run está en estado ${run.status}; solo se revierte uno aplicado.` };
  }
  const patch = run.patches?.[0];
  if (!patch) return { ok: false, status: 409, error: "El patch run no contiene parche." };
  const [file] = await db
    .select()
    .from(projectFiles)
    .where(and(eq(projectFiles.projectId, project.id), eq(projectFiles.filePath, patch.filePath)));
  if (!file) return { ok: false, status: 409, error: "El archivo ya no está indexado." };
  const diskCurrent = await readProjectFile(project.rootPath, patch.filePath);
  if (diskCurrent === null) {
    return { ok: false, status: 409, error: `El archivo ${patch.filePath} ya no existe en la carpeta del proyecto.` };
  }
  if (normalizeEol(diskCurrent) !== normalizeEol(patch.afterContent)) {
    return {
      ok: false,
      status: 409,
      error: "El archivo cambió después de aplicar el parche; no se revierte automáticamente.",
    };
  }

  await writeProjectFile(project.rootPath, patch.filePath, patch.beforeContent);
  await db
    .update(projectFiles)
    .set({
      content: patch.beforeContent,
      lineCount: patch.beforeContent.split("\n").length,
      estimatedTokens: estimateTokens(patch.beforeContent),
      extractedSelectors: extractStableSelectors(patch.beforeContent, file.route),
      isPatched: patch.beforeContent !== file.originalContent,
      updatedAt: new Date(),
    })
    .where(eq(projectFiles.id, file.id));
  const [revertedRun] = await db
    .update(securityPatchRuns)
    .set({
      status: "reverted",
      summary: `Rollback manual: se restauraron los bytes anteriores de ${patch.filePath}.`,
      updatedAt: new Date(),
    })
    .where(eq(securityPatchRuns.id, run.id))
    .returning();

  // Re-scan after restoring the bytes: a header patch may have resolved other
  // findings (e.g. CSP frame-ancestors covers X-Frame-Options); rollback must
  // reopen everything that is measured again, not only the target finding.
  const [freshFiles, flows, latestScanRows] = await Promise.all([
    db.select().from(projectFiles).where(eq(projectFiles.projectId, project.id)),
    db.select().from(qaFlows).where(eq(qaFlows.projectId, project.id)),
    db
      .select()
      .from(securityScans)
      .where(eq(securityScans.projectId, project.id))
      .orderBy(desc(securityScans.id))
      .limit(1),
  ]);
  const modules = modulesForLocalRescan(latestScanRows);
  const rawScan = await runSecurityScan({
    project,
    files: freshFiles,
    routes: xssRoutesFromFlows(flows),
    modules,
    authorized: true,
    captureDir: path.join(findingsDirectory(project.id), "security"),
  });
  const knowledge = await loadSecurityKnowledgeMap();
  const scanResult: SecurityScanResult = {
    ...rawScan,
    findings: withKnowledge(rawScan.findings, knowledge),
  };
  const persisted = await persistSecurityScanResult({ projectId: project.id, result: scanResult });
  const draftByKey = new Map(scanResult.findings.map((draft) => [draft.findingKey, draft]));
  const reopen = new Set(reopenedFindingKeys(scanResult.findings, persisted.findings));
  for (const row of persisted.findings) {
    if (!reopen.has(row.findingKey)) continue;
    const draft = draftByKey.get(row.findingKey);
    if (!draft) continue;
    await db
      .update(securityFindings)
      .set({
        status: "pending",
        scanId: persisted.scan.id,
        evidence: draft.evidence,
        filePath: draft.filePath ?? null,
        line: draft.line ?? null,
        route: draft.route ?? null,
        updatedAt: new Date(),
      })
      .where(eq(securityFindings.id, row.id));
  }
  const [updatedFinding] = await db
    .update(securityFindings)
    .set({ status: "pending", scanId: persisted.scan.id, updatedAt: new Date() })
    .where(eq(securityFindings.id, finding.id))
    .returning();
  return { ok: true, patchRun: toPublicPatchRun(revertedRun), finding: updatedFinding };
}

export { SECURITY_FOLDER_ONLY_MESSAGE };
