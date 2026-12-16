import type {
  FlowDiagnostics,
  FlowStep,
  ProjectFileRecord,
  QaFlowRecord,
} from "@/db/schema";
import { isBrowserAvailable } from "@/lib/browser";
import { evaluateFlowDeterministically } from "@/lib/mapper-engine";
import type { EvidenceTarget } from "@/lib/discovery/evidence";
import { lintProjectFiles } from "@/lib/jsx-a11y-lint";
import { runFlowWithPlaywright } from "@/lib/playwright-runner";

export type VerificationEngine = "playwright" | "heuristic";

export interface VerificationResult {
  engine: VerificationEngine;
  status: "OK" | "ADVERTENCIA" | "FALLIDO";
  durationMs: number;
  steps: FlowStep[];
  diagnostics: FlowDiagnostics;
  estimatedRepairTokens: number;
  /** Set when the real runner was skipped, so the caller can explain why. */
  fallbackReason?: string;
}

const PROBE_TIMEOUT_MS = 4_000;

/**
 * A reachable app is a precondition for a real run. The seeded demos point at
 * fictional paths and are not expected to answer.
 */
async function isReachable(baseUrl: string): Promise<boolean> {
  const target = baseUrl.replace(/\/$/, "");
  try {
    const response = await fetch(target, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return response.status < 500;
  } catch {
    return false;
  }
}

export interface VerifyFlowParams {
  flow: QaFlowRecord;
  files: ProjectFileRecord[];
  projectId: number;
  baseUrl: string;
  useFixtureRules: boolean;
  diffInfo?: { pixelDiffPercent: number; changedPixels: number };
  /** Findings from before a repair: photographed again even if now resolved. */
  evidenceTargets?: EvidenceTarget[];
  /** External URL re-maps allow hover/scroll/keyboard probes, never clicks. */
  discoveryPolicy?: "all" | "no-click";
}

/**
 * Runs the flow for real when Chromium and a reachable app exist, and falls
 * back to the static heuristic otherwise. The heuristic is a decision table,
 * not evidence: callers get `engine` so they never present it as a real run.
 */
export async function verifyFlow(params: VerifyFlowParams): Promise<VerificationResult> {
  const heuristic = (reason: string): VerificationResult => ({
    engine: "heuristic",
    fallbackReason: reason,
    ...evaluateFlowDeterministically(params.flow, params.files, params.diffInfo, {
      useFixtureRules: params.useFixtureRules,
    }),
  });

  let result: VerificationResult;
  if (!isBrowserAvailable()) {
    result = heuristic("No hay binario de Chromium disponible (QA_BROWSER_PATH o PATH).");
  } else if (!(await isReachable(params.baseUrl))) {
    result = heuristic(`La app no responde en ${params.baseUrl}.`);
  } else {
    try {
      const run = await runFlowWithPlaywright({
        flow: params.flow,
        projectId: params.projectId,
        baseUrl: params.baseUrl,
        files: params.files,
        evidenceTargets: params.evidenceTargets,
        discoveryPolicy: params.discoveryPolicy,
      });
      result = { engine: "playwright", ...run };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Playwright run failed for ${params.flow.code}:`, message);
      result = heuristic(`Falló la ejecución real: ${message}`);
    }
  }

  return withVerificationMeta(withStaticA11y(result, params));
}

/**
 * Stamps which engine produced the verdict on the diagnostics that get
 * persisted, so the panel can mark a heuristic verdict (no browser, target
 * unreachable) instead of showing it with the same face as a measured one.
 */
function withVerificationMeta(result: VerificationResult): VerificationResult {
  return {
    ...result,
    diagnostics: {
      ...result.diagnostics,
      engine: result.engine,
      ...(result.fallbackReason ? { fallbackReason: result.fallbackReason } : {}),
    },
  };
}

/**
 * Static jsx-a11y findings belong to the flow's own files and are attached to
 * every verification, browser or heuristic. A clean flow with an `<img>`
 * missing its alt is not clean: it turns ADVERTENCIA and the summary says why.
 */
function withStaticA11y(result: VerificationResult, params: VerifyFlowParams): VerificationResult {
  const findings = lintProjectFiles(params.files, params.flow.involvedFiles);
  if (findings.length === 0) return result;

  const rules = [...new Set(findings.map((finding) => finding.ruleId.replace(/^jsx-a11y\//, "")))].join(", ");
  return {
    ...result,
    status: result.status === "OK" ? "ADVERTENCIA" : result.status,
    diagnostics: {
      ...result.diagnostics,
      staticA11y: findings,
      summary:
        result.status === "OK"
          ? `${result.diagnostics.summary} ${findings.length} hallazgo(s) estáticos de accesibilidad (${rules}).`
          : result.diagnostics.summary,
    },
  };
}
