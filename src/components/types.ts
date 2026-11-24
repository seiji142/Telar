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
  VisualEvidence,
} from "@/db/schema";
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

export type ActiveTab = "mapper" | "repair" | "improvements" | "contract" | "audit";

export const GROQ_MODELS = [
  {
    id: "llama-3.3-70b-versatile",
    label: "Llama 3.3 70B",
    tier: "Lógica TS/JS · Mejoras",
  },
  {
    id: "llama-3.1-8b-instant",
    label: "Llama 3.1 8B Instant",
    tier: "Rápido · CSS y axe-core",
  },
  {
    id: "meta-llama/llama-4-scout-17b-16e-instruct",
    label: "Llama 4 Scout 17B",
    tier: "Tool calling balanceado",
  },
  {
    id: "qwen/qwen3-32b",
    label: "Qwen 3 32B",
    tier: "Parches precisos",
  },
] as const;

export type GroqModelId = (typeof GROQ_MODELS)[number]["id"];
