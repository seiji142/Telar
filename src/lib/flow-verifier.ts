import type {
  FlowDiagnostics,
  FlowStep,
  ProjectFileRecord,
  QaFlowRecord,
} from "@/db/schema";
import { isBrowserAvailable } from "@/lib/browser";
import { evaluateFlowDeterministically } from "@/lib/mapper-engine";
import type { EvidenceTarget } from "@/lib/discovery/evidence";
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

  if (!isBrowserAvailable()) {
    return heuristic("No hay binario de Chromium disponible (QA_BROWSER_PATH o PATH).");
  }

  if (!(await isReachable(params.baseUrl))) {
    return heuristic(`La app no responde en ${params.baseUrl}.`);
  }

  try {
    const result = await runFlowWithPlaywright({
      flow: params.flow,
      projectId: params.projectId,
      baseUrl: params.baseUrl,
      files: params.files,
      evidenceTargets: params.evidenceTargets,
    });
    return { engine: "playwright", ...result };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Playwright run failed for ${params.flow.code}:`, message);
    return heuristic(`Falló la ejecución real: ${message}`);
  }
}
