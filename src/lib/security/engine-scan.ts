import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type {
  SecurityEngineSummary,
  SecurityFindingDraft,
} from "../../db/schema.ts";
import {
  DEPS_ENGINE_CHAIN,
  ENGINE_CATALOG_VERSION,
  ENGINES_ENGINE_CHAIN,
  SEMGREP_RULES_RELATIVE_PATH,
  SEMGREP_RULES_VERSION,
  engineById,
  expectedVersionLabel,
  type SecurityEngineDescriptor,
  type SecurityEngineId,
  type SecurityEngineModuleId,
} from "./engine-catalog.ts";
import {
  createDefaultHost,
  defaultEngineRunner,
  minimalEngineEnv,
  probeEngine,
  type EngineHost,
  type EngineRunner,
} from "./engine-runner.ts";
import { parseOsvOutput } from "./engines/osv.ts";
import { parseNpmAuditOutput } from "./engines/npm-audit.ts";
import { parseSemgrepOutput } from "./engines/semgrep.ts";
import { parseGitleaksOutput } from "./engines/gitleaks.ts";
import { parseZapBaselineOutput } from "./engines/zap.ts";
import { checkLoopbackResolution } from "./scope.ts";
import { truncateRedacted } from "./engines/shared.ts";

export interface EngineModuleOptions {
  project: { baseUrl: string; rootPath?: string | null };
  runner?: EngineRunner;
  host?: EngineHost;
}

export interface EngineModuleResult {
  module: SecurityEngineModuleId;
  status: "ok" | "skipped" | "partial" | "failed";
  findings: SecurityFindingDraft[];
  engines: Record<string, SecurityEngineSummary>;
  reason?: string;
  failedEngines: number;
}

function skippedSummary(
  descriptor: SecurityEngineDescriptor,
  reasonCode: string,
  reason: string,
  detectedVersion?: string
): SecurityEngineSummary {
  return {
    id: descriptor.id,
    label: descriptor.label,
    module: descriptor.module,
    status: "skipped",
    expectedVersion: expectedVersionLabel(descriptor),
    ...(detectedVersion ? { detectedVersion } : {}),
    reasonCode,
    reason,
  };
}

function failedSummary(
  descriptor: SecurityEngineDescriptor,
  reasonCode: string,
  reason: string,
  durationMs: number
): SecurityEngineSummary {
  return {
    id: descriptor.id,
    label: descriptor.label,
    module: descriptor.module,
    status: "failed",
    expectedVersion: expectedVersionLabel(descriptor),
    reasonCode,
    reason,
    durationMs,
  };
}

function argsForEngine(
  descriptor: SecurityEngineDescriptor,
  input: EngineModuleOptions,
  host: EngineHost,
  reportPath?: string
): string[] {
  const rootPath = input.project.rootPath ?? host.cwd;
  switch (descriptor.id) {
    case "osv-scanner":
      return ["scan", "source", "--lockfile", "package-lock.json", "--format", "json"];
    case "npm-audit":
      return ["audit", "--json", "--package-lock-only"];
    case "semgrep":
      return [
        "scan",
        "--json",
        "--metrics=off",
        "--disable-version-check",
        "--config",
        path.resolve(host.cwd, SEMGREP_RULES_RELATIVE_PATH),
        rootPath,
      ];
    case "gitleaks":
      return [
        "dir",
        rootPath,
        "--report-format",
        "json",
        "--report-path",
        reportPath ?? "",
        "--redact",
        "--no-banner",
      ];
    case "zap-baseline":
      return ["-t", input.project.baseUrl, "-J", reportPath ?? "", "-z", "-silent"];
  }
}

function parseEngineFindings(
  id: SecurityEngineId,
  output: string,
  input: EngineModuleOptions,
  descriptor: SecurityEngineDescriptor,
  detectedVersion: string
): SecurityFindingDraft[] {
  const options = {
    rootPath: input.project.rootPath ?? undefined,
    engineVersion: detectedVersion,
    maxFindings: descriptor.maxFindings,
  };
  switch (id) {
    case "osv-scanner":
      return parseOsvOutput(output, options);
    case "npm-audit":
      return parseNpmAuditOutput(output, options);
    case "semgrep":
      return parseSemgrepOutput(output, options);
    case "gitleaks":
      return parseGitleaksOutput(output, options);
    case "zap-baseline":
      return parseZapBaselineOutput(output, options);
  }
}

async function executeEngine(
  descriptor: SecurityEngineDescriptor,
  input: EngineModuleOptions,
  host: EngineHost,
  runner: EngineRunner
): Promise<{ summary: SecurityEngineSummary; findings: SecurityFindingDraft[]; failed: boolean }> {
  const rootPath = input.project.rootPath;
  if (!rootPath) {
    const summary = skippedSummary(
      descriptor,
      "sin-root",
      "El proyecto no tiene rootPath; el motor no se ejecuta."
    );
    return { summary, findings: [], failed: false };
  }
  const probe = await probeEngine(descriptor, { host, runner });
  if (!probe.ok) {
    return {
      summary: skippedSummary(descriptor, probe.reasonCode, probe.reason, probe.detectedVersion),
      findings: [],
      failed: false,
    };
  }

  const startedAt = Date.now();
  const needsReportFile = descriptor.id === "gitleaks" || descriptor.id === "zap-baseline";
  let tempDir: string | null = null;
  let reportPath: string | undefined;
  try {
    if (needsReportFile) {
      tempDir = await mkdtemp(path.join(tmpdir(), "telar-engine-"));
      reportPath = path.join(tempDir, "report.json");
    }
    const args = argsForEngine(descriptor, input, host, reportPath);
    const run = await runner({
      executable: probe.command,
      args: [...probe.argsPrefix, ...args],
      cwd: rootPath,
      timeoutMs: descriptor.timeoutMs,
      outputLimitBytes: descriptor.outputLimitBytes,
      env: minimalEngineEnv(host.env),
    });
    const durationMs = Math.max(0, Date.now() - startedAt);

    if (run.timedOut) {
      return {
        summary: failedSummary(
          descriptor,
          "timeout",
          `${descriptor.label} superó el timeout de ${descriptor.timeoutMs} ms; se descartó su salida.`,
          durationMs
        ),
        findings: [],
        failed: true,
      };
    }
    if (run.truncated) {
      return {
        summary: failedSummary(
          descriptor,
          "output-limit",
          `${descriptor.label} excedió el límite de salida de ${descriptor.outputLimitBytes} bytes; se descartó.`,
          durationMs
        ),
        findings: [],
        failed: true,
      };
    }
    if (run.error) {
      return {
        summary: failedSummary(
          descriptor,
          "spawn-failed",
          `${descriptor.label} no pudo ejecutarse: ${truncateRedacted(run.error, 160)}`,
          durationMs
        ),
        findings: [],
        failed: true,
      };
    }
    if (run.code === null || !descriptor.okExitCodes.includes(run.code)) {
      return {
        summary: failedSummary(
          descriptor,
          "exit-code",
          `${descriptor.label} terminó con código ${run.code === null ? "desconocido" : run.code}.`,
          durationMs
        ),
        findings: [],
        failed: true,
      };
    }

    let output = run.stdout;
    if (reportPath) {
      const info = await stat(reportPath).catch(() => null);
      if (info && info.isFile()) {
        if (info.size > descriptor.outputLimitBytes) {
          return {
            summary: failedSummary(
              descriptor,
              "output-limit",
              `${descriptor.label} generó un reporte de ${info.size} bytes (límite ${descriptor.outputLimitBytes}); se descartó.`,
              durationMs
            ),
            findings: [],
            failed: true,
          };
        }
        const file = await readFile(reportPath, "utf8").catch(() => null);
        if (file && file.trim()) output = file;
      }
    }
    if (Buffer.byteLength(output, "utf8") > descriptor.outputLimitBytes) {
      return {
        summary: failedSummary(
          descriptor,
          "output-limit",
          `${descriptor.label} excedió el límite de salida de ${descriptor.outputLimitBytes} bytes; se descartó.`,
          durationMs
        ),
        findings: [],
        failed: true,
      };
    }
    try {
      const findings = parseEngineFindings(descriptor.id, output, input, descriptor, probe.detectedVersion);
      return {
        summary: {
          id: descriptor.id,
          label: descriptor.label,
          module: descriptor.module,
          status: "ok",
          expectedVersion: expectedVersionLabel(descriptor),
          detectedVersion: probe.detectedVersion,
          durationMs,
          findings: findings.length,
        },
        findings,
        failed: false,
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return {
        summary: failedSummary(descriptor, "parse-error", truncateRedacted(reason, 200), durationMs),
        findings: [],
        failed: true,
      };
    }
  } finally {
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined);
    }
  }
}

function missingRootResult(module: SecurityEngineModuleId, chain: readonly SecurityEngineId[]): EngineModuleResult {
  const engines: Record<string, SecurityEngineSummary> = {};
  for (const id of chain) {
    const descriptor = engineById(id);
    engines[id] = skippedSummary(
      descriptor,
      "sin-root",
      "El proyecto no tiene rootPath; el módulo no se ejecuta."
    );
  }
  return {
    module,
    status: "skipped",
    findings: [],
    engines,
    reason: "El proyecto no tiene carpeta local (rootPath); los motores no se ejecutan.",
    failedEngines: 0,
  };
}

export async function runDepsModule(input: EngineModuleOptions): Promise<EngineModuleResult> {
  const host = input.host ?? createDefaultHost();
  const runner = input.runner ?? defaultEngineRunner;
  const rootPath = input.project.rootPath;
  if (!rootPath) return missingRootResult("deps", DEPS_ENGINE_CHAIN);

  if (!host.fileExists(path.join(rootPath, "package-lock.json"))) {
    const engines: Record<string, SecurityEngineSummary> = {};
    const reason = "Falta package-lock.json en la raíz auditada; no se ejecutan motores de dependencias.";
    for (const id of DEPS_ENGINE_CHAIN) {
      engines[id] = skippedSummary(engineById(id), "sin-lockfile", reason);
    }
    return { module: "deps", status: "skipped", findings: [], engines, reason, failedEngines: 0 };
  }

  const engines: Record<string, SecurityEngineSummary> = {};
  const findings: SecurityFindingDraft[] = [];
  for (const id of DEPS_ENGINE_CHAIN) {
    const descriptor = engineById(id);
    const attempted = await executeEngine(descriptor, input, host, runner);
    engines[id] = attempted.summary;
    findings.push(...attempted.findings);
    if (attempted.summary.status === "ok") {
      return { module: "deps", status: "ok", findings, engines, failedEngines: 0 };
    }
    if (attempted.failed) {
      return {
        module: "deps",
        status: "failed",
        findings,
        engines,
        reason: attempted.summary.reason,
        failedEngines: 1,
      };
    }
  }
  const reason = "Ningún motor de dependencias con versión fijada está disponible (OSV-Scanner / npm audit).";
  return { module: "deps", status: "skipped", findings: [], engines, reason, failedEngines: 0 };
}

export async function runEnginesModule(input: EngineModuleOptions): Promise<EngineModuleResult> {
  const host = input.host ?? createDefaultHost();
  const runner = input.runner ?? defaultEngineRunner;
  if (!input.project.rootPath) return missingRootResult("engines", ENGINES_ENGINE_CHAIN);

  const engines: Record<string, SecurityEngineSummary> = {};
  const findings: SecurityFindingDraft[] = [];
  let okCount = 0;
  let failedEngines = 0;
  const loopback = await checkLoopbackResolution(input.project.baseUrl);

  for (const id of ENGINES_ENGINE_CHAIN) {
    const descriptor = engineById(id);
    if (id === "zap-baseline" && !loopback.ok) {
      engines[id] = skippedSummary(
        descriptor,
        "baseUrl-no-loopback",
        "ZAP baseline solo se ejecuta contra baseUrl loopback validada."
      );
      continue;
    }
    const attempted = await executeEngine(descriptor, input, host, runner);
    engines[id] = attempted.summary;
    findings.push(...attempted.findings);
    if (attempted.summary.status === "ok") okCount += 1;
    if (attempted.failed) failedEngines += 1;
  }

  const total = ENGINES_ENGINE_CHAIN.length;
  if (okCount === total) {
    return { module: "engines", status: "ok", findings, engines, failedEngines };
  }
  if (okCount > 0) {
    return {
      module: "engines",
      status: "partial",
      findings,
      engines,
      reason: `${okCount} de ${total} motores locales corrieron; revisá el estado por motor.`,
      failedEngines,
    };
  }
  if (failedEngines > 0) {
    return {
      module: "engines",
      status: "failed",
      findings: [],
      engines,
      reason: "Los motores locales fallaron; revisá el motivo por motor.",
      failedEngines,
    };
  }
  return {
    module: "engines",
    status: "skipped",
    findings: [],
    engines,
    reason: "No hay motores locales instalados con la versión fijada (Semgrep / gitleaks / ZAP baseline).",
    failedEngines: 0,
  };
}

export function engineVersionsSummary(): {
  engineCatalogVersion: string;
  engineRulesVersion: string;
} {
  return {
    engineCatalogVersion: ENGINE_CATALOG_VERSION,
    engineRulesVersion: SEMGREP_RULES_VERSION,
  };
}
