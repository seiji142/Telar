import type {
  SecurityEngineSummary,
  SecurityFindingDraft,
  SecurityModule,
  SecurityScanStatus,
  SecurityScanSummary,
  SecuritySeverity,
} from "../../db/schema.ts";
import { scanSast, type SastFileInput } from "./scan-sast.ts";
import { attachPassiveSources } from "./passive-source.ts";
import { scanPassive } from "./scan-passive.ts";
import { scanXss, type XssRouteInput } from "./scan-xss.ts";
import { SECURITY_PAYLOAD_VERSION } from "./payloads.ts";
import { engineVersionsSummary, runDepsModule, runEnginesModule } from "./engine-scan.ts";
import type { EngineHost, EngineRunner } from "./engine-runner.ts";
import {
  SECURITY_DEFAULT_LIMITS,
  SecurityBudget,
  checkLoopbackResolution,
  guardSecurityScan,
  type SecurityLimits,
} from "./scope.ts";

export interface SecurityScanInput {
  project: {
    id: number;
    mode?: string | null;
    baseUrl: string;
    slug?: string;
    rootPath?: string | null;
  };
  files: SastFileInput[] &
    Array<{ filePath: string; content: string; route: string }>;
  routes: XssRouteInput[];
  modules?: SecurityModule[];
  authorized: boolean;
  limits?: Partial<SecurityLimits>;
  now?: () => number;
  fetchImpl?: typeof fetch;
  captureDir?: string;
  engineRunner?: EngineRunner;
  engineHost?: EngineHost;
}

export interface SecurityScanResult {
  ok: boolean;
  status: SecurityScanStatus;
  modules: SecurityModule[];
  requestsUsed: number;
  durationMs: number;
  summary: SecurityScanSummary;
  findings: SecurityFindingDraft[];
}

export function countBySeverity(findings: Array<{ severity: string }>): Record<SecuritySeverity, number> {
  const counts: Record<SecuritySeverity, number> = { critico: 0, alto: 0, medio: 0, bajo: 0 };
  for (const finding of findings) {
    const severity = finding.severity as SecuritySeverity;
    if (severity in counts) counts[severity] += 1;
  }
  return counts;
}

export async function runSecurityScan(input: SecurityScanInput): Promise<SecurityScanResult> {
  const startedAt = Date.now();
  const now = input.now ?? (() => Date.now());
  const guard = guardSecurityScan({
    projectMode: input.project.mode,
    baseUrl: input.project.baseUrl,
    authorized: input.authorized,
    modules: input.modules,
  });
  if (!guard.ok) {
    const durationMs = Math.max(0, Date.now() - startedAt);
    const summary: SecurityScanSummary = {
      moduleStatus: {},
      skippedModules: {},
      limits: {
        maxRequests: input.limits?.maxRequests ?? SECURITY_DEFAULT_LIMITS.maxRequests,
        maxDurationMs: input.limits?.maxDurationMs ?? SECURITY_DEFAULT_LIMITS.maxDurationMs,
        requestTimeoutMs: input.limits?.requestTimeoutMs ?? SECURITY_DEFAULT_LIMITS.requestTimeoutMs,
      },
      payloadVersion: SECURITY_PAYLOAD_VERSION,
      requestsUsed: 0,
      durationMs,
      reason: guard.error,
      counts: countBySeverity([]),
      totalFindings: 0,
    };
    return {
      ok: false,
      status: "rejected",
      modules: input.modules ?? [],
      requestsUsed: 0,
      durationMs,
      summary,
      findings: [],
    };
  }

  const resolved = await checkLoopbackResolution(input.project.baseUrl);
  if (!resolved.ok) {
    const durationMs = Math.max(0, Date.now() - startedAt);
    const summary: SecurityScanSummary = {
      moduleStatus: {},
      skippedModules: {},
      limits: {
        maxRequests: input.limits?.maxRequests ?? SECURITY_DEFAULT_LIMITS.maxRequests,
        maxDurationMs: input.limits?.maxDurationMs ?? SECURITY_DEFAULT_LIMITS.maxDurationMs,
        requestTimeoutMs: input.limits?.requestTimeoutMs ?? SECURITY_DEFAULT_LIMITS.requestTimeoutMs,
      },
      payloadVersion: SECURITY_PAYLOAD_VERSION,
      requestsUsed: 0,
      durationMs,
      reason: resolved.reason,
      counts: countBySeverity([]),
      totalFindings: 0,
    };
    return {
      ok: false,
      status: "rejected",
      modules: input.modules ?? [],
      requestsUsed: 0,
      durationMs,
      summary,
      findings: [],
    };
  }

  const budget = new SecurityBudget(input.limits ?? {}, now);
  const selected = guard.modules;
  const findings: SecurityFindingDraft[] = [];
  const moduleStatus: SecurityScanSummary["moduleStatus"] = {};
  const skippedModules: Partial<Record<SecurityModule, string>> = {};
  let failedModules = 0;

  if (selected.includes("sast")) {
    try {
      findings.push(...scanSast(input.files));
      moduleStatus.sast = "ok";
    } catch (error) {
      moduleStatus.sast = "failed";
      skippedModules.sast = error instanceof Error ? error.message.slice(0, 200) : "Error en SAST.";
      failedModules += 1;
    }
  }

  if (selected.includes("passive")) {
    const result = await scanPassive({
      baseUrl: input.project.baseUrl,
      budget,
      fetchImpl: input.fetchImpl,
    });
    findings.push(...attachPassiveSources(result.findings, input.files));
    moduleStatus.passive = result.status;
    if (result.status !== "ok") {
      if (result.reason) skippedModules.passive = result.reason;
      failedModules += result.status === "failed" ? 1 : 0;
    }
  }

  if (selected.includes("xss")) {
    if (input.routes.length === 0) {
      moduleStatus.xss = "skipped";
      skippedModules.xss = "No hay rutas mapeadas para probar.";
    } else {
      const result = await scanXss({
        baseUrl: input.project.baseUrl,
        routes: input.routes,
        files: input.files,
        budget,
        captureDir: input.captureDir,
      });
      findings.push(...result.findings);
      moduleStatus.xss = result.status;
      if (result.status !== "ok") {
        if (result.reason) skippedModules.xss = result.reason;
        failedModules += result.status === "failed" ? 1 : 0;
      }
    }
  }

  const engineSummaries: Record<string, SecurityEngineSummary> = {};
  let engineModulesSelected = false;
  for (const moduleId of ["deps", "engines"] as const) {
    if (!selected.includes(moduleId)) continue;
    engineModulesSelected = true;
    const moduleInput = {
      project: { baseUrl: input.project.baseUrl, rootPath: input.project.rootPath },
      runner: input.engineRunner,
      host: input.engineHost,
    };
    try {
      const result =
        moduleId === "deps" ? await runDepsModule(moduleInput) : await runEnginesModule(moduleInput);
      findings.push(...result.findings);
      moduleStatus[moduleId] = result.status;
      Object.assign(engineSummaries, result.engines);
      if (result.reason && result.status !== "ok") skippedModules[moduleId] = result.reason;
      if (result.status === "failed") failedModules += 1;
    } catch (error) {
      moduleStatus[moduleId] = "failed";
      skippedModules[moduleId] =
        error instanceof Error
          ? `El módulo ${moduleId} falló: ${error.message.slice(0, 160)}`
          : `El módulo ${moduleId} falló.`;
      failedModules += 1;
    }
  }

  const requestsUsed = budget.requestsUsed;
  const durationMs = Math.max(0, Date.now() - startedAt);
  const statuses = Object.values(moduleStatus);
  const allOk = statuses.length > 0 && statuses.every((status) => status === "ok");
  const anyOk = statuses.some((status) => status === "ok");
  const status: SecurityScanStatus = allOk
    ? "completed"
    : anyOk || findings.length > 0
      ? "partial"
      : failedModules > 0
        ? "failed"
        : "partial";
  const summary: SecurityScanSummary = {
    moduleStatus,
    skippedModules,
    ...(budget.blockedRequests.length > 0 ? { blockedRequests: [...budget.blockedRequests] } : {}),
    limits: {
      maxRequests: budget.limits.maxRequests,
      maxDurationMs: budget.limits.maxDurationMs,
      requestTimeoutMs: budget.limits.requestTimeoutMs,
    },
    payloadVersion: SECURITY_PAYLOAD_VERSION,
    requestsUsed,
    durationMs,
    counts: countBySeverity(findings),
    totalFindings: findings.length,
    ...(Object.keys(engineSummaries).length > 0 ? { engines: engineSummaries } : {}),
    ...(engineModulesSelected ? engineVersionsSummary() : {}),
  };
  return {
    ok: true,
    status,
    modules: selected,
    requestsUsed,
    durationMs,
    summary,
    findings,
  };
}
