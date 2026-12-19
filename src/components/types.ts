import type {
  AuditTaskRecord,
  AxeViolation,
  FlowDiagnostics,
  FlowStep,
  ImprovementSuggestionRecord,
  MobileAuditResult,
  ProjectFileRecord,
  ProjectRecord,
  QaFlowRecord,
  RepairPatch,
  RepairRunRecord,
  RepairToolCall,
  SecurityFindingRecord,
  SecurityPatchGate,
  SecurityPatchTokens,
  SecurityScanRecord,
  VisualEvidence,
} from "@/db/schema";
import type { ProbeRecheck } from "@/lib/discovery/recheck";
import type {
  AuditFinding,
  ImprovementTimingStage,
  ModuleNode,
  UiLibraryRec,
} from "@/lib/architecture-audit";

export type {
  AuditTaskRecord,
  AxeViolation,
  FlowDiagnostics,
  FlowStep,
  ImprovementSuggestionRecord,
  MobileAuditResult,
  ProjectFileRecord,
  ProjectRecord,
  QaFlowRecord,
  RepairPatch,
  RepairRunRecord,
  RepairToolCall,
  SecurityFindingRecord,
  SecurityPatchGate,
  SecurityPatchTokens,
  SecurityScanRecord,
  VisualEvidence,
  AuditFinding,
  ImprovementTimingStage,
  ModuleNode,
  UiLibraryRec,
};

export interface ProjectSummary extends ProjectRecord {
  counts: {
    total: number;
    ok: number;
    warning: number;
    failed: number;
    selectors: number;
    indexedFiles: number;
    aiTokensUsed: number;
    tokensSaved: number;
  };
}

export interface ProjectDetailPayload {
  project: ProjectRecord;
  files: ProjectFileRecord[];
  flows: QaFlowRecord[];
  repairs: RepairRunRecord[];
  suggestions: ImprovementSuggestionRecord[];
  contract: Record<string, unknown>;
  groqEnvConfigured: boolean;
  groqSecondaryConfigured: boolean;
  /** Machine switch for the external provider (key + explicit opt-in). */
  externalProviderConfigured: boolean;
}

export interface AuditPayload {
  summary: {
    score: string;
    verdict: string;
    headline: string;
    benchmarks: { label: string; value: string; note: string }[];
  };
  findings: AuditFinding[];
  modules: ModuleNode[];
  uiLibraries: UiLibraryRec[];
  timingGuide: ImprovementTimingStage[];
  tasks: AuditTaskRecord[];
}

export type ActiveTab = "mapper" | "repair" | "improvements" | "security" | "contract" | "audit";

export interface SecurityFindingView
  extends Omit<SecurityFindingRecord, "createdAt" | "updatedAt" | "scanId"> {
  scanId: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface SecurityScanView extends Omit<SecurityScanRecord, "createdAt"> {
  createdAt: string;
}

export interface SecurityPatchRunView {
  id: number;
  findingId: number;
  projectId: number;
  status: "proposed" | "applied" | "failed" | "reverted" | string;
  provider: string;
  model: string;
  gate: SecurityPatchGate | null;
  patches: Array<{
    filePath: string;
    searchBlock: string;
    replaceBlock: string;
    linesAdded: number;
    linesRemoved: number;
    explanation: string;
    gate?: SecurityPatchGate;
  }>;
  diff: string;
  tokens: SecurityPatchTokens;
  summary: string;
  createdAt: string;
  updatedAt: string;
}

export interface SecurityOverviewPayload {
  latestScan: SecurityScanView | null;
  scans: SecurityScanView[];
  findings: SecurityFindingView[];
  patchRuns: SecurityPatchRunView[];
}

export const GROQ_MODELS = [
  {
    id: "auto",
    label: "Automático",
    tier: "Router · geometría al chico, lógica al grande",
  },
  {
    id: "openai/gpt-oss-120b",
    label: "GPT-OSS 120B",
    tier: "Lógica TS/JS · Mejoras",
  },
  {
    id: "openai/gpt-oss-20b",
    label: "GPT-OSS 20B",
    tier: "Rápido · CSS y axe-core",
  },
  {
    id: "qwen/qwen3.8-27b",
    label: "Qwen 3.8 27B",
    tier: "Parches precisos",
  },
] as const;

export type GroqModelId = (typeof GROQ_MODELS)[number]["id"];
