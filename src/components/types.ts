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

export type ActiveTab = "mapper" | "repair" | "improvements" | "contract" | "audit";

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
