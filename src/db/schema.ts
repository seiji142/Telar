import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
  real,
  timestamp,
  jsonb,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import type { PatchGate } from "../lib/patch-gate";
import type { StaticA11yFinding } from "../lib/jsx-a11y-lint";

export interface ExtractedSelector {
  selector: string;
  strategy: "data-testid" | "id" | "name" | "aria-label" | "role" | "css";
  element: string;
  label: string;
  route: string;
  stability: number;
  fieldType?: string;
  heuristicValue?: string;
  line: number;
}

/**
 * What the page looked like right after a step that changed the DOM. Without
 * it, an overflow that only exists while a tooltip is open is measured after
 * the tooltip closed and reads as a clean page.
 */
export interface StepMeasurement {
  viewport: "desktop" | "mobile";
  overflowPx: number;
  offenderSelector: string | null;
  offenderTag: string | null;
  seriousAxe: number;
  tapTargetViolations: number;
  /** The per-run axe cap was reached, so this step has no accessibility data. */
  axeSkipped?: boolean;
}

/**
 * The vocabularies live in arrays so the TypeScript union and the Zod schema that
 * validates a PATCH are built from the same list. They drifted once: the route
 * rejected every flow with a discovered `inspect` step, which the UI showed as a
 * red toast on "Guardar y verificar".
 */
export const FLOW_ACTIONS = [
  "goto",
  "fill",
  "click",
  "select",
  "hover",
  "scroll",
  "press",
  "assert_text",
  "assert_network",
  "assert_visual",
  "inspect",
  "discover",
] as const;
export type FlowAction = (typeof FLOW_ACTIONS)[number];

export const PROBE_KINDS = ["hover", "scroll", "click", "tab", "focus", "text"] as const;
export type ProbeKind = (typeof PROBE_KINDS)[number];

export const PROBE_SOURCES = [
  "css-hover",
  "source-hover",
  "scroll-container",
  "disclosure",
  "document-scroll",
  "residual-button",
  "keyboard-tab",
  "covered-control",
  "unreachable-control",
  "clipped-text",
] as const;
export type ProbeSource = (typeof PROBE_SOURCES)[number];

export const SKIP_REASONS = [
  "touch",
  "absent",
  "unactionable",
  "unverified",
  "not-safe",
  "budget",
  "repeat",
  "not-applicable",
  "navigation",
] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

export interface ProbeMeta {
  kind: ProbeKind;
  source: ProbeSource;
}

/** What the discovery pass did and, more importantly, what it left out. */
export interface DiscoveryItem {
  selector: string;
  /**
   * Id of the flow step this item came from. The evidence capture names its
   * files after it, so the panel can ask for "the image of this finding".
   * Optional because rows stored before the field existed do not carry it.
   */
  stepId?: string;
  kind: ProbeKind;
  source: ProbeSource;
  viewport: "desktop" | "mobile";
  outcome:
    | "tested"
    | "no-effect"
    | "budget"
    | "absent"
    | "unactionable"
    | "unverified"
    | "not-safe"
    | "touch"
    | "not-applicable"
    | "navigation"
    | "repeat";
  /** True when the step behind this row ended in ADVERTENCIA or FALLIDO. */
  finding?: boolean;
  note?: string;
  offenderSelector?: string | null;
  filePath?: string | null;
  line?: number | null;
  snippet?: string | null;
}

export interface DiscoveryReport {
  tested: number;
  noEffect: number;
  cut: number;
  budgetExhausted: boolean;
  remaining: number;
  items: DiscoveryItem[];
}

export interface FlowStep {
  id: string;
  order: number;
  action: FlowAction;
  selector: string;
  selectorStrategy: "data-testid" | "id" | "name" | "aria-label" | "role" | "url" | "css";
  label: string;
  value: string;
  fieldType?: string;
  heuristicRule?: string;
  expected?: string;
  /** `OMITIDO`: the step does not apply to this viewport (hover on touch). */
  status: "OK" | "ADVERTENCIA" | "FALLIDO" | "OMITIDO";
  durationMs: number;
  errorMsg?: string;
  measurement?: StepMeasurement;
  /** Declared steps are the human or mapper contract. Discovered steps must not block the rest. */
  origin?: "discovered" | "declared";
  probe?: ProbeMeta;
  skipReason?: SkipReason;
  /** A probe that ran but changed nothing is not OK. The UI reads this, not a green pill. */
  probeEffect?: "changed" | "none";
  matchNote?: string;
}

export interface NetworkEvent {
  method: string;
  url: string;
  status: number;
  durationMs: number;
  payloadPreview?: string;
  error?: string;
}

export interface DomMutation {
  type: "childList" | "attributes" | "characterData";
  target: string;
  summary: string;
  timestampMs: number;
}

export interface ConsoleEvent {
  level: "error" | "warning" | "info";
  message: string;
  source: string;
  line: number;
  /** 1-based column when the browser reported one; lets a source map pick the segment. */
  column?: number;
}

export interface VisualIssue {
  viewport: string;
  kind: "overflow" | "contrast" | "overlap" | "clipping" | "target-size";
  selector: string;
  metric: string;
  expected: string;
  measured: string;
  details: string;
}

export interface AxeViolation {
  ruleId: string;
  impact: "critical" | "serious" | "moderate" | "minor";
  wcagTags: string[];
  selector: string;
  viewport: "desktop" | "mobile" | "both";
  description: string;
  failureSummary: string;
  helpUrl: string;
}

export interface MobileCheckItem {
  id: string;
  label: string;
  pass: boolean;
  measured: string;
  expected: string;
  library: "@axe-core/playwright" | "playwright-geometry" | "web-vitals";
}

export interface MobileAuditResult {
  viewport: string;
  devicePreset: string;
  status: "OK" | "ADVERTENCIA" | "FALLIDO";
  overflowPx: number;
  tapTargetViolations: number;
  /** Set by the real runner; absent on the synthetic healthy audit. */
  brokenImages?: number;
  brokenImageOffenders?: Array<{ selector: string; src: string }>;
  minInputFontPx: number;
  metaViewportOk: boolean;
  clsScore: number;
  checks: MobileCheckItem[];
}

export interface VisualEvidence {
  sceneKey: string;
  viewport: "mobile" | "desktop";
  dimensions: string;
  beforePath: string;
  afterPath: string | null;
  hasBeforeCapture: boolean;
  hasAfterCapture: boolean;
  beforeCapturedAt: string;
  afterCapturedAt: string | null;
  pixelDiffPercent: number | null;
  changedPixels: number | null;
  captionBefore: string;
  captionAfter: string;
}

export interface FlowDiagnostics {
  summary: string;
  errorType:
    | "none"
    | "runtime_js"
    | "network_validation"
    | "render_failure"
    | "visual_layout"
    | "visual_contrast"
    | "logic_calculation";
  rootFile?: string;
  errorLine?: number;
  errorSnippet?: string;
  desktopStatus?: "OK" | "ADVERTENCIA" | "FALLIDO";
  /**
   * Which engine produced this verdict: the real Chromium run or the static
   * heuristic fallback. The panel must not present a heuristic verdict with the
   * same face as a measured one.
   */
  engine?: "playwright" | "heuristic";
  /** Why the real runner could not run; only present when engine is heuristic. */
  fallbackReason?: string;
  consoleErrors: ConsoleEvent[];
  networkEvents: NetworkEvent[];
  domMutations: DomMutation[];
  visualIssue?: VisualIssue | null;
  axeViolations?: AxeViolation[];
  mobileAudit?: MobileAuditResult;
  visualEvidence?: VisualEvidence;
  heuristicNotes?: string;
  /**
   * Controls under the 24px tap-target minimum, with the element that failed
   * and its source line. A count alone gives the repair agent nothing to aim at.
   */
  tapTargetOffenders?: Array<{
    selector: string;
    widthPx: number;
    heightPx: number;
    tag: string;
    filePath?: string;
    line?: number;
  }>;
  /**
   * Static accessibility findings from the sources (eslint-plugin-jsx-a11y
   * recommended rules): no browser needed, each with its file and line.
   */
  staticA11y?: StaticA11yFinding[];
  discovery?: DiscoveryReport;
  /**
   * Stage 4: the probe a repair aimed at, measured again by the verification.
   * It lives here because `repair_runs` has no free JSON column and because the
   * panel must survive a refresh, not only the request that produced it.
   */
  probeRecheck?: ProbeRecheck | null;
  /**
   * Visual proof of every finding a repair aimed at: the same region of the
   * page before and after the patch. A visual change has to be seen, not only
   * described by a number.
   */
  findingEvidence?: FindingEvidence[];
}

/** One finding, as the page looked before and after the repair. */
export interface FindingEvidence {
  stepId: string;
  viewport: "desktop" | "mobile";
  label: string;
  selector: string;
  beforeUrl: string;
  afterUrl: string | null;
  beforeStatus: FlowStep["status"];
  afterStatus: FlowStep["status"] | "absent";
  /** The finding no longer reproduces after the patch. */
  resolved?: boolean;
}

/** The probe that motivated a repair, re-measured on the persisted flow. */
export interface ProbeRecheck {
  stepId: string;
  selector: string;
  kind: string;
  viewport: "desktop" | "mobile";
  beforeStatus: FlowStep["status"];
  afterStatus: FlowStep["status"] | "absent";
  beforeOverflowPx: number;
  afterOverflowPx: number;
  /**
   * False when the probe disappeared: a missing probe proves nothing. True when
   * it ran OK or when it stopped reproducing the finding.
   */
  resolved: boolean;
  /** The new pass did not produce the probe: the defect is gone, not skipped. */
  notReproduced?: boolean;
}

export interface RepairToolCall {
  step: number;
  tool:
    | "read_file"
    | "search_code"
    | "apply_surgical_patch"
    | "run_deterministic_mapper"
    | "capture_after_png";
  args: Record<string, string | number | boolean>;
  resultSummary: string;
  durationMs: number;
  /** Prorated turn total kept for compatibility; not a per-tool measurement. */
  tokens: number;
  /** Exact Groq usage for the turn, repeated on each tool call from that turn. */
  turn?: number;
  estimatedPromptTokens?: number;
  promptTokens?: number;
  completionTokens?: number;
  /**
   * Prompt tokens this turn got from the provider's cache. They do not count
   * against its rate limit, so the panel shows them apart from the spend.
   */
  cachedTokens?: number;
  /** Zero-based configured account, wall-clock waits requested, and HTTP attempts. */
  accountIndex?: number;
  waitedMs?: number;
  attempts?: number;
  /** Actual range returned by read_file, rather than the requested range. */
  readWindow?: {
    startLine: number;
    endLine: number;
    totalLines: number;
    truncated: boolean;
    startChar?: number;
    endChar?: number;
    totalChars?: number;
    nextStartChar?: number;
  };
}

/**
 * Where the patch was tested before it reached the project folder.
 * `none` means the project has no repository to isolate into, so the patch was
 * written first and restored on failure: the panel must say that, not imply the
 * stronger guarantee.
 */
export interface PatchIsolation {
  kind: "worktree" | "none";
  /** Why there is no isolation: sin-git, worktree-fallo, dependencias-fallaron, sin-compilador. */
  reason?: string;
}

export interface RepairPatch {
  filePath: string;
  searchBlock: string;
  replaceBlock: string;
  beforeContent: string;
  afterContent: string;
  linesAdded: number;
  linesRemoved: number;
  explanation: string;
  gate?: PatchGate;
  isolation?: PatchIsolation;
  /** Model that produced this patch: the router can send different ones per turn. */
  model?: string;
}

export const SECURITY_MODULES = ["sast", "passive", "xss", "deps", "engines"] as const;
export type SecurityModule = (typeof SECURITY_MODULES)[number];
export type SecuritySeverity = "critico" | "alto" | "medio" | "bajo";
export type SecurityConfidence = "alta" | "media" | "baja";
export type SecurityFindingStatus = "pending" | "dismissed" | "resolved" | "patched";
export type SecurityPatchRunStatus = "proposed" | "applied" | "failed" | "reverted";
export type SecurityScanStatus = "completed" | "partial" | "failed" | "rejected";
export type SecurityEngineStatus = "ok" | "skipped" | "failed";

export interface SecurityEngineSummary {
  id: string;
  label?: string;
  module: "deps" | "engines";
  status: SecurityEngineStatus;
  expectedVersion: string;
  detectedVersion?: string;
  reason?: string;
  reasonCode?: string;
  durationMs?: number;
  findings?: number;
}

export interface SecurityEvidence {
  summary?: string;
  filePath?: string;
  line?: number;
  patternId?: string;
  maskedValue?: string;
  snippet?: string;
  request?: {
    method: string;
    url: string;
    query?: Record<string, string>;
  };
  response?: {
    status: number;
    headers?: Record<string, string>;
    contentType?: string;
  };
  dom?: string;
  rawFragment?: string;
  capturePath?: string;
  rule?: string;
  headerName?: string;
  cookieName?: string;
  attribute?: string;
  sourcePattern?: string;
  observed?: string[];
  route?: string;
  requests?: number;
  blocked?: string[];
  scannedAt?: string;
  durationMs?: number;
  knowledgeKey?: string;
  plainDescription?: string;
  engine?: string;
  engineVersion?: string;
  packageName?: string;
  packageVersion?: string;
  ecosystem?: string;
  advisoryId?: string;
  fixedVersion?: string;
  pluginId?: string;
  engineRule?: string;
  engineRulesVersion?: string;
  engineCatalogVersion?: string;
  aliases?: string[];
  [key: string]: unknown;
}

export interface SecurityFindingDraft {
  code: string;
  kind: string;
  severity: SecuritySeverity;
  confidence: SecurityConfidence;
  title: string;
  rationale: string;
  remediation: string;
  filePath?: string | null;
  line?: number | null;
  route?: string | null;
  findingKey: string;
  evidence: SecurityEvidence;
}

export interface SecurityScanSummary {
  moduleStatus: Partial<Record<SecurityModule, "ok" | "skipped" | "partial" | "failed">>;
  skippedModules: Partial<Record<SecurityModule, string>>;
  blockedRequests?: string[];
  limits: {
    maxRequests: number;
    maxDurationMs: number;
    requestTimeoutMs: number;
  };
  payloadVersion?: string;
  requestsUsed: number;
  durationMs: number;
  reason?: string;
  counts?: Record<SecuritySeverity, number>;
  totalFindings?: number;
  engines?: Record<string, SecurityEngineSummary>;
  engineCatalogVersion?: string;
  engineRulesVersion?: string;
}

export interface SecurityPatchGate {
  status: "ok" | "preexisting" | "failed" | "skipped";
  reason?: string;
  errors?: string[];
  baselineStatus?: "ok" | "failed" | "skipped";
  durationMs: number;
}

export interface SecurityPatchTokens {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface SecurityPatch {
  filePath: string;
  searchBlock: string;
  replaceBlock: string;
  beforeContent: string;
  afterContent: string;
  linesAdded: number;
  linesRemoved: number;
  explanation: string;
  gate?: SecurityPatchGate;
}

export const projects = pgTable("projects", {
  id: serial("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  rootPath: text("root_path").notNull(),
  baseUrl: text("base_url").notNull(),
  framework: text("framework").notNull(),
  /** "folder" scans a local directory; "url" audits remote URLs without source. */
  mode: text("mode").notNull().default("folder"),
  /** Newline-separated URLs for a "url" project; empty for a folder project. */
  urls: text("urls").notNull().default(""),
  browserEngine: text("browser_engine")
    .notNull()
    .default("chrome-headless-shell 134 · Playwright + @axe-core"),
  totalFiles: integer("total_files").notNull().default(0),
  totalRepoTokens: integer("total_repo_tokens").notNull().default(0),
  lastMappedAt: timestamp("last_mapped_at", { withTimezone: true }).notNull().defaultNow(),
  mapDurationMs: integer("map_duration_ms").notNull().default(0),
  mapperTokensUsed: integer("mapper_tokens_used").notNull().default(0),
  status: text("status").notNull().default("needs_repair"),
  /**
   * This project's code may leave the machine for an external provider
   * (Gemini). Off by default: the machine still needs its own opt-in
   * (`GEMINI_API_KEY` + `REPAIR_ALLOW_EXTERNAL_PROVIDER`) and the free tier
   * trains on the content it receives.
   */
  allowExternalProvider: boolean("allow_external_provider").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const projectFiles = pgTable("project_files", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  filePath: text("file_path").notNull(),
  language: text("language").notNull().default("tsx"),
  route: text("route").notNull().default("/"),
  content: text("content").notNull(),
  originalContent: text("original_content").notNull(),
  lineCount: integer("line_count").notNull().default(0),
  estimatedTokens: integer("estimated_tokens").notNull().default(0),
  extractedSelectors: jsonb("extracted_selectors")
    .$type<ExtractedSelector[]>()
    .notNull()
    .default([]),
  isPatched: boolean("is_patched").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const qaFlows = pgTable("qa_flows", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  code: text("code").notNull(),
  name: text("name").notNull(),
  category: text("category").notNull().default("happy_path"),
  route: text("route").notNull().default("/"),
  status: text("status").notNull().default("OK"),
  humanEdited: boolean("human_edited").notNull().default(false),
  businessRule: text("business_rule").notNull().default(""),
  durationMs: integer("duration_ms").notNull().default(420),
  steps: jsonb("steps").$type<FlowStep[]>().notNull().default([]),
  diagnostics: jsonb("diagnostics").$type<FlowDiagnostics>().notNull(),
  involvedFiles: jsonb("involved_files").$type<string[]>().notNull().default([]),
  estimatedRepairTokens: integer("estimated_repair_tokens").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const repairRuns = pgTable("repair_runs", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  flowId: integer("flow_id")
    .notNull()
    .references(() => qaFlows.id, { onDelete: "cascade" }),
  flowCode: text("flow_code").notNull(),
  flowName: text("flow_name").notNull(),
  provider: text("provider").notNull().default("groq-simulador-local"),
  model: text("model").notNull().default("llama-3.3-70b-versatile"),
  status: text("status").notNull().default("verified"),
  promptTokens: integer("prompt_tokens").notNull().default(0),
  completionTokens: integer("completion_tokens").notNull().default(0),
  totalTokens: integer("total_tokens").notNull().default(0),
  baselineRepoTokens: integer("baseline_repo_tokens").notNull().default(0),
  tokensSaved: integer("tokens_saved").notNull().default(0),
  savingsPercent: real("savings_percent").notNull().default(0),
  durationMs: integer("duration_ms").notNull().default(0),
  summary: text("summary").notNull(),
  toolCalls: jsonb("tool_calls").$type<RepairToolCall[]>().notNull().default([]),
  patches: jsonb("patches").$type<RepairPatch[]>().notNull().default([]),
  verifiedBefore: text("verified_before").notNull().default("FALLIDO"),
  verifiedAfter: text("verified_after").notNull().default("OK"),
  beforeSnapshotUrl: text("before_snapshot_url"),
  afterSnapshotUrl: text("after_snapshot_url"),
  pixelDiffPercent: real("pixel_diff_percent"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const improvementSuggestions = pgTable("improvement_suggestions", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  code: text("code").notNull(),
  category: text("category").notNull().default("ui_ux"), // "code" | "ui_ux"
  title: text("title").notNull(),
  rationale: text("rationale").notNull(),
  impact: text("impact").notNull().default("alto"), // "alto" | "medio" | "bajo"
  effort: text("effort").notNull().default("rápido"), // "rápido" | "moderado"
  viewport: text("viewport").notNull().default("both"), // "desktop" | "mobile" | "both"
  filePath: text("file_path").notNull(),
  route: text("route").notNull().default("/"),
  sourceSignal: text("source_signal").notNull().default("@axe-core/playwright"),
  beforeSnippet: text("before_snippet").notNull().default(""),
  afterSnippet: text("after_snippet").notNull().default(""),
  status: text("status").notNull().default("pending"), // "pending" | "applied" | "dismissed"
  provider: text("provider").notNull().default("groq-advisor-local"),
  model: text("model").notNull().default("llama-3.3-70b-versatile"),
  tokensUsed: integer("tokens_used").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const auditTasks = pgTable("audit_tasks", {
  id: serial("id").primaryKey(),
  phase: integer("phase").notNull(),
  phaseTitle: text("phase_title").notNull(),
  layer: text("layer").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  modulePath: text("module_path").notNull(),
  priority: text("priority").notNull().default("alta"),
  effort: text("effort").notNull().default("2 días"),
  completed: boolean("completed").notNull().default(false),
  notes: text("notes").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const securityKnowledge = pgTable("security_knowledge", {
  id: serial("id").primaryKey(),
  key: text("key").notNull().unique(),
  kind: text("kind").notNull().default("general"),
  label: text("label").notNull(),
  plainDescription: text("plain_description").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const securityScans = pgTable("security_scans", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("completed"),
  modules: jsonb("modules").$type<SecurityModule[]>().notNull().default([]),
  requestsUsed: integer("requests_used").notNull().default(0),
  durationMs: integer("duration_ms").notNull().default(0),
  summary: jsonb("summary").$type<SecurityScanSummary>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const securityFindings = pgTable(
  "security_findings",
  {
    id: serial("id").primaryKey(),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    scanId: integer("scan_id").references(() => securityScans.id, { onDelete: "set null" }),
    code: text("code").notNull(),
    kind: text("kind").notNull(),
    severity: text("severity").notNull(),
    confidence: text("confidence").notNull(),
    title: text("title").notNull(),
    rationale: text("rationale").notNull(),
    remediation: text("remediation").notNull(),
    filePath: text("file_path"),
    line: integer("line"),
    route: text("route"),
    findingKey: text("finding_key").notNull(),
    evidence: jsonb("evidence").$type<SecurityEvidence>().notNull().default({}),
    status: text("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("security_findings_project_key_idx").on(table.projectId, table.findingKey)]
);

export const securityPatchRuns = pgTable("security_patch_runs", {
  id: serial("id").primaryKey(),
  findingId: integer("finding_id")
    .notNull()
    .references(() => securityFindings.id, { onDelete: "cascade" }),
  projectId: integer("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("proposed"),
  provider: text("provider").notNull().default("security-local"),
  model: text("model").notNull().default("deterministic"),
  gate: jsonb("gate").$type<SecurityPatchGate | null>(),
  patches: jsonb("patches").$type<SecurityPatch[]>().notNull().default([]),
  diff: text("diff").notNull().default(""),
  tokens: jsonb("tokens").$type<SecurityPatchTokens>().notNull().default({
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
  }),
  summary: text("summary").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type ProjectRecord = typeof projects.$inferSelect;
export type ProjectFileRecord = typeof projectFiles.$inferSelect;
export type QaFlowRecord = typeof qaFlows.$inferSelect;
export type RepairRunRecord = typeof repairRuns.$inferSelect;
export type ImprovementSuggestionRecord = typeof improvementSuggestions.$inferSelect;
export type AuditTaskRecord = typeof auditTasks.$inferSelect;
export type SecurityScanRecord = typeof securityScans.$inferSelect;
export type SecurityFindingRecord = typeof securityFindings.$inferSelect;
export type SecurityPatchRunRecord = typeof securityPatchRuns.$inferSelect;
export type SecurityKnowledgeRecord = typeof securityKnowledge.$inferSelect;
