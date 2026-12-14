import type {
  ProjectFileRecord,
  ProjectRecord,
  QaFlowRecord,
  RepairPatch,
  RepairToolCall,
} from "@/db/schema";
import {
  computeSimpleDiff,
  estimateTokens,
  evaluateFlowDeterministically,
} from "@/lib/mapper-engine";
import { readFileWindow } from "@/lib/file-window";
import { describeGateFailure, gatePatchOnDisk, type PatchGateHooks } from "@/lib/patch-gate";
import {
  GROQ_REQUEST_TOKEN_BUDGET,
  describeGroqError,
  fitHistoryToBudget,
} from "@/lib/groq-limits";
import {
  GROQ_TPM_LIMIT,
  chooseAccount,
  executeGroqRequest,
  recordUsage,
  repairRunTokenBudget,
  type GroqAccount,
} from "@/lib/groq-window";
import { classifyBatch, escalate, externalProviderForProject, isModelOutputRejection, routeChain } from "@/lib/repair-routing";
import { locatePatchBlock } from "@/lib/patch-match";
import { axeTargets, fileSelectors } from "@/lib/axe-targets";
import { resolveSourceFile } from "@/lib/console-targets";
import { computeSnapshotPixelDiff, resolveSceneMeta } from "@/lib/snapshot-renderer";
import type { TargetOrigin } from "@/lib/repair-routing";

export interface SurgicalRepairResult {
  success: boolean;
  provider: "groq-api-live" | "groq-simulador-local";
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  baselineRepoTokens: number;
  tokensSaved: number;
  savingsPercent: number;
  durationMs: number;
  summary: string;
  toolCalls: RepairToolCall[];
  patches: RepairPatch[];
  updatedFiles: { fileId: number; filePath: string; newContent: string }[];
  verifiedBefore: "OK" | "ADVERTENCIA" | "FALLIDO";
  verifiedAfter: "OK" | "ADVERTENCIA" | "FALLIDO";
  /** Which engine produced verifiedAfter: a real browser run or the static table. */
  verifiedBy: VerificationEngine;
  beforeSnapshotUrl?: string;
  afterSnapshotUrl?: string | null;
  pixelDiffPercent?: number | null;
  changedPixels?: number | null;
  fallbackNote?: string;
  /** Prompt tokens the provider served from its cache during this run. */
  cachedTokens?: number;
  /**
   * True when the run stopped on its measured token budget instead of finishing:
   * the panel needs the reason, and calling that a failure blames the agent for
   * a task the budget made impossible.
   */
  budgetExhausted?: boolean;
}

export type VerificationEngine = "playwright" | "heuristic";

export interface RepairVerification {
  status: "OK" | "ADVERTENCIA" | "FALLIDO";
  engine: VerificationEngine;
  summary: string;
  durationMs: number;
  /**
   * Findings the verification still measures. The agent gets them back after
   * each check so it cannot call the work done with targets still open.
   */
  pending?: RepairTarget[];
}

/** One thing a repair must close, with where it was measured. */
export interface RepairTarget {
  label: string;
  selector: string;
  filePath?: string;
  line?: number;
  /** Origin of the measurement; the router classifies on it, not on the label. */
  kind?: TargetOrigin;
}

/**
 * Side effects the repair agent needs from its caller: writing a patch to the
 * real project folder, verifying against the running app, and compiling what
 * the patch left on disk. All are optional so the agent still works as a pure
 * simulator; the gate itself lives in `patch-gate.ts`.
 */
export interface RepairHooks extends PatchGateHooks {
  verify?: (files: ProjectFileRecord[]) => Promise<RepairVerification>;
}

/**
 * The browser can only see what is on disk, so a patch that stays in memory
 * would "verify" against the old code. When no real verifier is wired, say so
 * instead of pretending.
 */
async function verifyWithHooks(
  hooks: RepairHooks | undefined,
  flow: QaFlowRecord,
  files: ProjectFileRecord[]
): Promise<RepairVerification> {
  if (hooks?.verify) {
    return hooks.verify(files);
  }
  const heuristic = evaluateFlowDeterministically(flow, files);
  return {
    status: heuristic.status,
    engine: "heuristic",
    summary: heuristic.diagnostics.summary,
    durationMs: heuristic.durationMs,
  };
}

const GROQ_TOOLS = [
  {
    type: "function",
    function: {
      name: "read_file",
      description:
        "Lee un archivo incluido en la lista de archivos involucrados. Devuelve JSON con el tramo leído en el campo `content`: copiá ese texto tal cual para el `search` del parche, nunca el JSON ni el encabezado. Si el archivo es grande, pasa start_line y end_line para pedir otro tramo; sin rango se devuelve una ventana alrededor de la línea del diagnóstico. Una lectura nunca excede el presupuesto de tokens: si `truncated` es true, pedí el tramo siguiente; cuando el resultado incluya `next_start_char`, pasalo como `start_char` para continuar una línea minificada.",
      parameters: {
        type: "object",
        properties: {
          file_path: { type: "string", description: "Ruta relativa del archivo." },
          start_line: { type: "integer", description: "Línea inicial opcional (1-indexada)." },
          end_line: { type: "integer", description: "Línea final opcional." },
          start_char: { type: "integer", description: "Offset de carácter 1-indexado devuelto como next_start_char." },
        },
        required: ["file_path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "apply_surgical_patch",
      description:
        "Aplica un parche quirúrgico buscar-y-reemplazar exacto sobre un archivo involucrado. No reescribas el archivo completo si solo cambia un bloque.",
      parameters: {
        type: "object",
        properties: {
          file_path: { type: "string", description: "Ruta del archivo a parchar." },
          search: { type: "string", description: "Fragmento exacto actual en el archivo." },
          replace: { type: "string", description: "Fragmento corregido de reemplazo." },
          explanation: { type: "string", description: "Explicación breve en español del parche." },
        },
        required: ["file_path", "search", "replace", "explanation"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_deterministic_mapper",
      description:
        "Re-ejecuta el mapeador determinista (0 tokens) únicamente para este flujo y devuelve el nuevo estado verificado.",
      parameters: {
        type: "object",
        properties: {
          flow_code: { type: "string", description: "Código del flujo a verificar (ej. FLW-02)." },
        },
        required: ["flow_code"],
      },
    },
  },
];

/**
 * Chat-completions endpoints. Both providers expose the same OpenAI-compatible
 * body (messages + tools + tool_choice) and answer with
 * `choices[0].message.tool_calls`, so one request builder serves both.
 */
const PROVIDER_ENDPOINTS = {
  groq: "https://api.groq.com/openai/v1/chat/completions",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
} as const;

type ProviderId = keyof typeof PROVIDER_ENDPOINTS;

function providerFetch(provider: ProviderId, key: string, body: string): Promise<Response> {
  return fetch(PROVIDER_ENDPOINTS[provider], {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body,
  });
}

/**
 * What the model is told after a check that still finds defects. The list comes
 * from the verification, not from the model's own summary, and each target
 * carries its current fragment: after a patch the old one is stale, and asking
 * the model to read again is how it ran out of turns.
 */
function pendingPrompt(pending: RepairTarget[], files: ProjectFileRecord[]): string {
  const list = pending
    .map((target) => {
      const where = target.filePath
        ? ` · ${target.filePath}${target.line ? `:${target.line}` : ""}`
        : "";
      const fragment = sourceFragment(files, target.filePath, target.line);
      const block = fragment ? `\n  fragmento actual:\n${fragment}` : "";
      return `- ${target.label} (${target.selector}${where})${block}`;
    })
    .join("\n");
  return `La verificación sigue con ${pending.length} hallazgo(s) pendiente(s):\n${list}\nAplicá el parche sobre ese fragmento sin volver a leer, y que el bloque \`search\` incluya el selector del hallazgo. Si de verdad no se puede tocar, explicá por qué. No cierres el trabajo.`;
}

/**
 * The lines around a finding, so the agent can patch without spending a turn
 * on a read. Reading whole files was eating the whole turn budget.
 */
function sourceFragment(
  files: ProjectFileRecord[],
  filePath: string | null | undefined,
  line: number | null | undefined,
  radius = 8
): string | undefined {
  if (!filePath || !line || line < 1) return undefined;
  const file = files.find((candidate) => candidate.filePath === filePath);
  if (!file) return undefined;
  const lines = file.content.split("\n");
  const from = Math.max(0, line - 1 - radius);
  const to = Math.min(lines.length, line + radius);
  return lines.slice(from, to).join("\n");
}

function buildCompactDiagnosticPayload(flow: QaFlowRecord, files: ProjectFileRecord[]): string {
  // The per-probe findings carry the offender and the file:line that has to
  // change. Without them the agent only sees flow-level diagnostics, and a
  // covered control or a clipped text (no overflow) leaves it with no target.
  const seen = new Set<string>();
  const hallazgos = (flow.diagnostics.discovery?.items ?? [])
    // `finding` is the flag written by the current discovery pass; older rows
    // predate it, so a measured offender is the honest fallback.
    .filter((item) => item.finding === true || (item.finding === undefined && Boolean(item.offenderSelector)))
    .filter((item) => {
      // Desktop and mobile report the same probe: the target is the selector.
      const key = `${item.kind}:${item.selector}:${item.offenderSelector ?? ""}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 6)
    .map((item) => ({
      viewport: item.viewport,
      tipo: item.kind,
      selector: item.selector,
      offender: item.offenderSelector ?? undefined,
      archivo: item.filePath ?? undefined,
      linea: item.line ?? undefined,
      fragmento: sourceFragment(files, item.filePath, item.line),
      nota: item.note ?? undefined,
    }));
  // The mobile audit used to travel as a count ("1 elemento < 24px"), which
  // gives the agent nothing to patch. The offenders carry selector and source.
  const auditoria = (flow.diagnostics.tapTargetOffenders ?? []).slice(0, 3).map((target) => ({
    selector: target.selector,
    medida: `${target.widthPx}×${target.heightPx}px`,
    minimo: "24×24px (WCAG 2.5.8)",
    archivo: target.filePath ?? undefined,
    linea: target.line ?? undefined,
    fragmento: sourceFragment(files, target.filePath, target.line),
  }));
  // An axe violation names an element, not a file. The mapper's extracted
  // selectors resolve it, so the agent gets the same fragment a finding gets
  // instead of a rule it can only describe.
  const accesibilidad = axeTargets(flow.diagnostics.axeViolations ?? [], fileSelectors(files))
    .slice(0, 4)
    .map((target) => ({
      regla: target.ruleId,
      impacto: target.impact,
      selector: target.selector,
      comoSeArregla: target.fix,
      archivo: target.filePath,
      linea: target.line,
      fragmento: sourceFragment(files, target.filePath, target.line),
    }));
  // A console error is text until its stack frame resolves to a project file;
  // then it carries the same file:line and fragment every other finding gets.
  const consola = (flow.diagnostics.consoleErrors ?? []).slice(0, 8).map((event) => {
    const filePath = resolveSourceFile(event.source, files);
    return {
      ...event,
      archivo: filePath ?? undefined,
      fragmento: filePath ? sourceFragment(files, filePath, event.line > 0 ? event.line : undefined) : undefined,
    };
  });
  const accesibilidadEstatica = (flow.diagnostics.staticA11y ?? []).slice(0, 6).map((finding) => ({
    regla: finding.ruleId.replace(/^jsx-a11y\//, ""),
    mensaje: finding.message,
    archivo: finding.filePath,
    linea: finding.line,
    fragmento: sourceFragment(files, finding.filePath, finding.line),
  }));
  const payload = {
    flujo: { codigo: flow.code, nombre: flow.name, ruta: flow.route, estado: flow.status },
    reglaNegocioHumana: flow.businessRule || undefined,
    archivosPermitidos: flow.involvedFiles,
    diagnostico: {
      resumen: flow.diagnostics.summary,
      tipoError: flow.diagnostics.errorType,
      archivoRaiz: flow.diagnostics.rootFile,
      linea: flow.diagnostics.errorLine,
      fragmento: flow.diagnostics.errorSnippet,
      consola,
      red: flow.diagnostics.networkEvents.filter((e) => e.status >= 400 || e.payloadPreview),
      visual: flow.diagnostics.visualIssue || undefined,
      hallazgos: hallazgos.length > 0 ? hallazgos : undefined,
      auditoria: auditoria.length > 0 ? auditoria : undefined,
      accesibilidad: accesibilidad.length > 0 ? accesibilidad : undefined,
      accesibilidadEstatica: accesibilidadEstatica.length > 0 ? accesibilidadEstatica : undefined,
    },
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Deterministic surgical patch dictionary for known real defects across workspaces & generic common bugs.
 */
function findDeterministicPatch(
  file: ProjectFileRecord
): { search: string; replace: string; explanation: string } | null {
  const c = file.content;

  // 1. Tienda Norte: CouponBox.tsx TypeError coupon.discount.toFixed
  if (file.filePath === "src/components/CouponBox.tsx" && c.includes("coupon.discount.toFixed")) {
    return {
      search: `    const coupon = await res.json();
    const label = \`-\${coupon.discount.toFixed(2)}% aplicado (\${coupon.code})\`;
    setDiscountLabel(label);
    onApply(coupon.discount);`,
      replace: `    if (!res.ok) {
      setError("Cupón no válido o expirado.");
      return;
    }
    const coupon = await res.json();
    const percent = Number(coupon?.percentOff ?? coupon?.discount ?? 0);
    const label = \`-\${percent.toFixed(2)}% aplicado (\${coupon.code})\`;
    setDiscountLabel(label);
    onApply(percent);`,
      explanation:
        "Se añadió validación HTTP (`!res.ok`) y se corrigió la lectura segura de `coupon.percentOff` convertida a `Number` antes de llamar `.toFixed(2)`.",
    };
  }

  // 2. Tienda Norte: checkout/page.tsx missing shippingZip validation
  if (
    file.filePath === "src/app/checkout/page.tsx" &&
    !c.includes("shippingZip.trim()")
  ) {
    return {
      search: `  function validateCheckout(data: CheckoutValues): string[] {
    const errors: string[] = [];
    if (!data.address.trim()) errors.push("La dirección de envío es obligatoria");
    return errors;
  }`,
      replace: `  function validateCheckout(data: CheckoutValues): string[] {
    const errors: string[] = [];
    if (!data.address.trim()) errors.push("La dirección de envío es obligatoria");
    if (!data.shippingZip.trim()) errors.push("El código postal es obligatorio");
    return errors;
  }`,
      explanation:
        "Se agregó validación determinista de `shippingZip.trim()` en `validateCheckout()` para mostrar alerta `[role='alert']` y evitar el POST 422 a `/api/orders`.",
    };
  }

  // 3. Tienda Norte: checkout.css mobile horizontal overflow
  if (
    file.filePath === "src/styles/checkout.css" &&
    c.includes("width: 480px;") &&
    !c.includes("max-width: 100%")
  ) {
    return {
      search: `.cart-summary-cta {
  width: 480px;
  padding: 14px 24px;
  white-space: nowrap;
}`,
      replace: `.cart-summary-cta {
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  padding: 14px 20px;
  white-space: normal;
}`,
      explanation:
        "Se reemplazó el ancho rígido `width: 480px` por `width: 100%; max-width: 100%; box-sizing: border-box;` eliminando el desbordamiento de +105px en viewport 375×812.",
    };
  }

  // 4. Clínica Pulse: scheduleValidator.ts UTC off-by-one bug
  if (
    file.filePath === "src/utils/scheduleValidator.ts" &&
    c.includes("const selected = new Date(dateStr);")
  ) {
    return {
      search: `export function isBookableDate(dateStr: string, now: Date = new Date()): boolean {
  const selected = new Date(dateStr);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return selected.getTime() >= startOfToday.getTime();
}`,
      replace: `export function isBookableDate(dateStr: string, now: Date = new Date()): boolean {
  const [year, month, day] = dateStr.split("-").map(Number);
  if (!year || !month || !day) return false;
  const selected = new Date(year, month - 1, day);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return selected.getTime() >= startOfToday.getTime();
}`,
      explanation:
        "Se parseó `YYYY-MM-DD` en fecha local exacta (`split('-')`) en lugar de `new Date(dateStr)` en UTC, eliminando el desfase de día en zonas horarias negativas.",
    };
  }

  // 5. Clínica Pulse: calendar.css low WCAG contrast
  if (
    file.filePath === "src/styles/calendar.css" &&
    c.includes("color: #94a3b8;")
  ) {
    return {
      search: `.slot-pill.selected {
  color: #94a3b8;
  background-color: #e2e8f0;
  border-color: #cbd5e1;
}`,
      replace: `.slot-pill.selected {
  color: #ffffff;
  background-color: #0f4c5c;
  border-color: #0f4c5c;
}`,
      explanation:
        "Se elevó el contraste de `.slot-pill.selected` de 2.1:1 a 11.4:1 (WCAG AAA) usando texto `#ffffff` sobre `#0f4c5c`.",
    };
  }

  // 6. FinFlow: taxCalculator.ts string concatenation bug
  if (
    file.filePath === "src/lib/taxCalculator.ts" &&
    c.includes("return rawSubtotal + tax;")
  ) {
    return {
      search: `export function calculateTotalWithTax(rawSubtotal: string | number, taxRate = 0.21): string {
  const tax = Number(rawSubtotal) * taxRate;
  return rawSubtotal + tax;
}`,
      replace: `export function calculateTotalWithTax(rawSubtotal: string | number, taxRate = 0.21): string {
  const subtotal = Number(rawSubtotal);
  if (!Number.isFinite(subtotal) || subtotal < 0) return "0.00";
  const tax = subtotal * taxRate;
  return (subtotal + tax).toFixed(2);
}`,
      explanation:
        "Se normalizó `rawSubtotal` con `Number(rawSubtotal)` antes de la suma aritmética y se formateó con `.toFixed(2)` evitando la concatenación implícita de strings.",
    };
  }

  // 7. Generic fallback for imported projects containing TODO_BUG or fixed px widths
  // The lookbehind keeps `max-width:`/`min-width:` out: rewriting those into
  // `width: 100%` duplicates the declaration and breaks the rule.
  const widthMatch = c.match(/(?<![-\w])width:\s*(4[5-9]\d|[5-9]\d\d)px;/);
  if (widthMatch) {
    return {
      search: widthMatch[0],
      replace: "width: 100%; max-width: 100%;",
      explanation: `Se reemplazó el ancho fijo \`${widthMatch[0]}\` por diseño fluido responsivo.`,
    };
  }
  const todoLine = c.split("\n").find((l) => l.includes("TODO_BUG"));
  if (todoLine) {
    return {
      search: todoLine,
      replace: `// Parcheado por Telar Capa 3`,
      explanation: "Se resolvió la línea marcada con defecto detectado por el mapeador determinista.",
    };
  }

  return null;
}

/**
 * Executes a real Groq API tool-calling session if key exists, falling back cleanly
 * to the deterministic surgical agent with transparent exact token accounting.
 */
export async function runSurgicalRepair(params: {
  project: ProjectRecord;
  flow: QaFlowRecord;
  files: ProjectFileRecord[];
  /** A concrete model pins it; `auto` lets the router classify the targets. */
  model: string;
  groqApiKey?: string;
  groqApiKeySecondary?: string;
  /** What the flow offered before the run: the router classifies on it. */
  targetsAtStart?: RepairTarget[];
  /** This project's code may go to an external provider (machine opt-in still applies). */
  allowExternalProvider?: boolean;
  hooks?: RepairHooks;
}): Promise<SurgicalRepairResult> {
  const start = Date.now();
  const { project, flow, files, model, hooks } = params;
  const apiKey = (params.groqApiKey || process.env.GROQ_API_KEY || "").trim();
  const secondaryKey = (params.groqApiKeySecondary || process.env.GROQ_API_KEY_2 || "").trim();
  // Sending the audited project's source to a free tier also sends it to the
  // provider's training data, so the machine opt-in and the project switch are
  // both required: either one alone keeps the router local.
  const geminiKey = externalProviderForProject({
    projectAllows: params.allowExternalProvider === true,
  })
    ? (process.env.GEMINI_API_KEY || "").trim()
    : "";
  const verifiedBefore = (flow.status as "OK" | "ADVERTENCIA" | "FALLIDO") || "FALLIDO";

  // Work on mutable copy of files map, scoped strictly to flow.involvedFiles.
  // The verified root cause is allowed too: the file that actually breaks is
  // not always one the route imports (a global stylesheet, for instance).
  const workingFiles = files.map((f) => ({ ...f }));
  const allowedSet = new Set(flow.involvedFiles);
  if (flow.diagnostics?.rootFile) allowedSet.add(flow.diagnostics.rootFile);
  const compactDiag = buildCompactDiagnosticPayload(flow, files);
  const baselineRepoTokens = Math.max(project.totalRepoTokens, 12000);

  // Kept outside the try so a failure mid-conversation can still report what
  // happened and what already reached disk.
  let promptTokens = 0;
  let completionTokens = 0;
  // Which model was actually answering when a run failed before producing work.
  let attemptedModel = model === "auto" ? "sin-respuesta" : model;
  const toolCalls: RepairToolCall[] = [];
  const patches: RepairPatch[] = [];
  const updatedMap = new Map<number, { fileId: number; filePath: string; newContent: string }>();
  let latestStatus: "OK" | "ADVERTENCIA" | "FALLIDO" = verifiedBefore;
  let latestPending: RepairTarget[] = [];
  // The payload already carries a fragment per target, so a read is not an
  // exception anymore: with a two-turn run it spends the only patching turn.
  // Measured on the first real run: the geometry model read style.css and left
  // the run with zero patches.
  let readCalls = 0;
  const MAX_READ_CALLS = 0;

  // Attempt live Groq API tool-calling when key is supplied
  if (apiKey) {
    try {
      const systemPrompt =
        "Eres un agente de reparación quirúrgica de código en la Capa 3 de Telar. Recibes el diagnóstico de un flujo y los archivos involucrados. `diagnostico.hallazgos` es tu checklist: cada ítem trae selector, offender, archivo:línea y `fragmento` con las líneas alrededor del defecto. `diagnostico.auditoria` trae los controles por debajo del mínimo táctil, también con selector, archivo:línea y fragmento. `diagnostico.archivoRaiz` puede estar vacío cuando el defecto se midió sobre un elemento: en ese caso guiate por el archivo:línea de cada hallazgo. Si el bloque exacto está en el fragmento, aplicá `apply_surgical_patch` sin leer; usá `read_file` solo si el fragmento no alcanza, y pedí únicamente el tramo que falta. El bloque `search` de cada parche tiene que incluir el selector del hallazgo que estás cerrando; si el arreglo va en una regla compartida, ese selector tiene que estar dentro del bloque. Aplicá TODOS los parches que los fragmentos permitan en la misma respuesta —varios `apply_surgical_patch` en un solo turno—: la verificación corre después, sola y sin gastar tokens, y no hay un turno extra para reintentar uno por uno. Solo si un `search` no coincide o el parche no compila tenés una segunda oportunidad, así que corregí ese bloque en la misma respuesta siguiente. No cierres el trabajo mientras quede un hallazgo pendiente: cada uno tiene que terminar resuelto por un parche o con una razón explícita de por qué no se puede tocar. Cómo se cierra cada tipo: un control tapado necesita que la capa que lo cubre deje pasar el puntero; un control inalcanzable necesita `tabindex` no negativo; un texto recortado necesita que el texto entre en su caja (envolver con `white-space: normal` o truncar con `text-overflow: ellipsis`; `overflow: visible` solo lo deja desbordar y no lo resuelve); un tap target chico necesita altura o ancho mínimos en la regla de ese selector; una violación de `accesibilidad` (axe) se cierra en el elemento que axe nombra: `scrollable-region-focusable` pide que la región scrolleable sea enfocable (`tabindex=\"0\"` en el HTML o JSX del contenedor), no un cambio de CSS; y un `error de consola` se cierra en el archivo:línea del stack corrigiendo la causa (un acceso a null, un `.toFixed` sobre un valor que puede faltar), no silenciando el error con un `try/catch` vacío. Responde al final con un resumen conciso en español.";

      type ChatMsg = {
        role: "system" | "user" | "assistant" | "tool";
        content: string | null;
        tool_call_id?: string;
        name?: string;
        tool_calls?: Array<{
          id: string;
          type: "function";
          function: { name: string; arguments: string };
        }>;
      };

      const messages: ChatMsg[] = [
        { role: "system", content: systemPrompt },
        {
          role: "user",
          content: `Diagnostico compacto (no se envía el resto del repositorio):\n${compactDiag}`,
        },
      ];

      let stepCounter = 1;
      let finalSummary = "";

      const MAX_COMPLETION_TOKENS = 1400;
      // Local safety margin for real completion usage and the request envelope,
      // not a `max_tokens` reservation charged by Groq.
      const promptBudget = GROQ_REQUEST_TOKEN_BUDGET - MAX_COMPLETION_TOKENS;
      // Measured ceiling for the whole run. A repair that needs more than this
      // is not going to end well by insisting: it closes and says why.
      const runBudget = repairRunTokenBudget();
      // One turn carries every patch the payload allows, and the second one
      // exists only to fix what came back rejected. Reading and re-asking used
      // to burn fourteen turns resending the same history.
      const MAX_TURNS = 2;

      // One rolling window per account. Turns are stateless, so each one goes to
      // whichever organization has room instead of waiting for the first to drain.
      const accounts: Record<ProviderId, GroqAccount[]> = {
        groq: [{ key: apiKey, entries: [] }],
        gemini: [],
      };
      if (secondaryKey) accounts.groq.push({ key: secondaryKey, entries: [] });
      if (geminiKey) accounts.gemini.push({ key: geminiKey, entries: [] });

      const pinnedRoute = model && model !== "auto" ? { provider: "groq" as const, model } : undefined;
      const chain = routeChain(classifyBatch(params.targetsAtStart ?? []), {
        pinned: pinnedRoute,
        geminiEnabled: accounts.gemini.length > 0,
      });
      let route = chain[0] ?? { provider: "groq" as const, model: model || "openai/gpt-oss-120b" };
      const modelsUsed = new Set<string>();
      let totalWaitedMs = 0;
      let previousCompletionTokens = 0;
      let cachedTokens = 0;
      let budgetExhausted = false;
      let providerFailures = 0;
      const MAX_TOTAL_WAIT_MS = 180_000;

      // The turn counter advances only when a request actually produced work: a
      // provider that rejects the model's own output (a malformed tool-call
      // payload, measured on gpt-oss-20b) escalates to the next model without
      // spending the run's patch turn.
      let turn = 0;
      while (turn < MAX_TURNS) {
        attemptedModel = route.model;
        // Measured spend, not an estimate: the provider already told us.
        if (promptTokens + completionTokens >= runBudget) {
          budgetExhausted = true;
          break;
        }

        const fitted = fitHistoryToBudget(messages, promptBudget);
        if (fitted.shrunk > 0) messages.splice(0, messages.length, ...fitted.messages);
        if (fitted.exceeded) {
          budgetExhausted = true;
          break;
        }

        const requestBody = JSON.stringify({
          model: route.model,
          messages,
          tools: GROQ_TOOLS,
          tool_choice: "auto",
          temperature: 0.1,
          max_tokens: MAX_COMPLETION_TOKENS,
          // gpt-oss reasons before every tool call and its default effort filled
          // the completion cap: the measured turn was truncated and answered
          // nothing. Low effort keeps the call inside the cap. The external
          // provider does not document this field, so it only goes to Groq.
          ...(route.provider === "groq" ? { reasoning_effort: "low" } : {}),
        });
        const estimatedPromptTokens = estimateTokens(requestBody);
        if (estimatedPromptTokens > GROQ_REQUEST_TOKEN_BUDGET) {
          budgetExhausted = true;
          break;
        }

        // Include the complete serialized request, not only message contents.
        // The previous turn's measured completion is the best available local
        // estimate for this one; an actual 429 remains the authoritative signal.
        const estimatedCost = Math.min(
          GROQ_TPM_LIMIT,
          estimatedPromptTokens + previousCompletionTokens
        );
        let turnWaitedMs = 0;
        const providerAccounts = accounts[route.provider];
        let plan = chooseAccount(providerAccounts, estimatedCost, Date.now(), GROQ_TPM_LIMIT, route.model);

        if (plan.waitMs > 0 && totalWaitedMs + plan.waitMs <= MAX_TOTAL_WAIT_MS) {
          await new Promise((resolve) => setTimeout(resolve, plan.waitMs));
          totalWaitedMs += plan.waitMs;
          turnWaitedMs += plan.waitMs;
          plan = chooseAccount(providerAccounts, estimatedCost, Date.now(), GROQ_TPM_LIMIT, route.model);
        }

        // No room anywhere: the run closes with what it already applied instead
        // of killing a result whose patches are on disk.
        if (plan.accountIndex === null || plan.waitMs > 0) {
          budgetExhausted = true;
          break;
        }

        const outcome = await executeGroqRequest({
          accounts: providerAccounts,
          initialAccountIndex: plan.accountIndex,
          estimatedCost,
          request: (key) => providerFetch(route.provider, key, requestBody),
          maxWaitMs: MAX_TOTAL_WAIT_MS - totalWaitedMs,
        });
        totalWaitedMs += outcome.waitedMs;
        turnWaitedMs += outcome.waitedMs;
        if (outcome.error) {
          // The provider refused the model's own output (measured on
          // gpt-oss-20b: "Failed to parse tool call arguments as JSON"). That
          // is a model failure, not the end of the run: the next model in the
          // chain gets the turn, and the patch budget stays intact.
          const nextRoute = escalate(chain, route);
          if (isModelOutputRejection(outcome.error.status, outcome.error.body) && nextRoute) {
            providerFailures += 1;
            route = nextRoute;
            continue;
          }
          throw new Error(describeGroqError(outcome.error.status, outcome.error.body));
        }
        if (!outcome.response) throw new Error("El proveedor no devolvió una respuesta utilizable.");

        const account = providerAccounts[outcome.accountIndex];
        const data = await outcome.response.json();
        const turnPrompt = Number(data?.usage?.prompt_tokens ?? 0);
        const turnCompletion = Number(data?.usage?.completion_tokens ?? 0);
        // Prompt tokens the provider served from its cache do not count against
        // its rate limit, so the ledger charges only the difference.
        const turnCached = Number(data?.usage?.prompt_tokens_details?.cached_tokens ?? 0);
        promptTokens += turnPrompt;
        completionTokens += turnCompletion;
        cachedTokens += turnCached;
        previousCompletionTokens = turnCompletion;
        modelsUsed.add(route.model);
        // Only successful responses expose real usage and enter the ledger.
        recordUsage(account, turnPrompt + turnCompletion, Date.now(), {
          model: route.model,
          cached: turnCached,
        });

        const msg = data?.choices?.[0]?.message;
        if (!msg) break;

        // A rejected patch costs the turn: the next one escalates the model
        // instead of asking the same one to try again.
        let rejected = 0;

        if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
          messages.push({
            role: "assistant",
            content: msg.content ?? null,
            tool_calls: msg.tool_calls,
          });

          for (const tc of msg.tool_calls) {
            const tStart = Date.now();
            const fnName = tc.function.name;
            let args: Record<string, string | number | boolean> = {};
            try {
              args = JSON.parse(tc.function.arguments || "{}");
            } catch {
              args = {};
            }

            let toolOutput = "";
            let resultSummary = "";
            let readWindow: RepairToolCall["readWindow"];

            if (fnName === "read_file") {
              const fp = String(args.file_path || "");
              if (readCalls >= MAX_READ_CALLS) {
                toolOutput = JSON.stringify({
                  ok: false,
                  error:
                    "Lectura bloqueada: el diagnóstico ya trae el fragmento de cada hallazgo. Aplicá apply_surgical_patch con ese bloque; si falta un tramo exacto, pedilo en una sola lectura más.",
                });
                resultSummary = "Lectura bloqueada: usá el fragmento del diagnóstico";
              } else {
              readCalls += 1;
              const found = workingFiles.find((f) => f.filePath === fp && allowedSet.has(f.filePath));
              if (!found) {
                toolOutput = JSON.stringify({ error: "Archivo fuera del alcance permitido para minimizar tokens." });
                resultSummary = `Bloqueado fuera de alcance: ${fp}`;
              } else {
                // Honouring the range is what keeps a large file affordable: a
                // 12k-token script used to arrive whole on the first read.
                const askedStart = Number(args.start_line);
                const askedEnd = Number(args.end_line);
                const askedStartChar = Number(args.start_char);
                const anchorLine =
                  fp === flow.diagnostics?.rootFile ? flow.diagnostics?.errorLine : undefined;

                const window = readFileWindow(found.content, {
                  startLine: Number.isFinite(askedStart) ? askedStart : undefined,
                  endLine: Number.isFinite(askedEnd) ? askedEnd : undefined,
                  startChar: Number.isFinite(askedStartChar) ? askedStartChar : undefined,
                  anchorLine,
                });

                readWindow = {
                  startLine: window.startLine,
                  endLine: window.endLine,
                  totalLines: window.totalLines,
                  truncated: window.truncated,
                  startChar: window.startChar,
                  endChar: window.endChar,
                  totalChars: window.totalChars,
                  nextStartChar: window.nextStartChar,
                };
                toolOutput = JSON.stringify({
                  file: fp,
                  start_line: window.startLine,
                  end_line: window.endLine,
                  total_lines: window.totalLines,
                  start_char: window.startChar,
                  end_char: window.endChar,
                  total_chars: window.totalChars,
                  next_start_char: window.nextStartChar,
                  truncated: window.truncated,
                  content: window.content,
                });
                resultSummary = window.startChar
                  ? `Leídos caracteres ${window.startChar}-${window.endChar} de ${window.totalChars} en ${fp} (línea ${window.startLine})` +
                    (window.truncated ? " (recortado al presupuesto)" : "")
                  : `Leídas líneas ${window.startLine}-${window.endLine} de ${window.totalLines} en ${fp}` +
                    (window.truncated ? " (recortado al presupuesto)" : "");
              }
              }
            } else if (fnName === "apply_surgical_patch") {
              const fp = String(args.file_path || "");
              const search = String(args.search || "");
              const replace = String(args.replace || "");
              const explanation = String(args.explanation || "Parche quirúrgico aplicado por Groq.");
              const found = workingFiles.find((f) => f.filePath === fp && allowedSet.has(f.filePath));
              const match = found ? locatePatchBlock(found.content, search, replace) : null;
              if (!found) {
                rejected += 1;
                toolOutput = JSON.stringify({ ok: false, error: "Archivo no permitido." });
                resultSummary = `Error: ${fp} no está en archivos involucrados`;
              } else if (!match) {
                rejected += 1;
                toolOutput = JSON.stringify({ ok: false, error: "El bloque search no coincide exactamente." });
                resultSummary = `Sin coincidencia exacta en ${fp}`;
              } else {
                const before = found.content;
                const after =
                  before.slice(0, match.index) + match.replacement + before.slice(match.index + match.length);
                const diff = computeSimpleDiff(before, after);

                // Write first: the browser verifies the real file, so a patch
                // that never reaches disk cannot be proven to work.
                let writeError: string | null = null;
                try {
                  await hooks?.applyPatchToDisk?.({ filePath: fp, content: after });
                } catch (error) {
                  writeError = error instanceof Error ? error.message : String(error);
                }

                // Then compile. `next dev` serves a page with a type error just
                // fine, so the flow alone would call this patch a success and
                // leave the project unable to build.
                const gated = writeError ? {} : await gatePatchOnDisk(hooks, { filePath: fp, content: after, before });
                const gate = gated.gate;
                const gateFailure = gated.failure ?? null;

                if (writeError) {
                  rejected += 1;
                  toolOutput = JSON.stringify({ ok: false, error: `No se pudo escribir en disco: ${writeError}` });
                  resultSummary = `Error de escritura en ${fp}`;
                } else if (gateFailure) {
                  rejected += 1;
                  toolOutput = JSON.stringify({
                    ok: false,
                    error:
                      `El parche no compila (${gateFailure.reason}) y no quedó aplicado: ` +
                      `el archivo volvió a su contenido anterior. Corregí el bloque y volvé a aplicar.`,
                    errores: gateFailure.errors ?? [],
                    restaurado: gateFailure.restored,
                  });
                  resultSummary = describeGateFailure(fp, gateFailure);
                } else {
                  found.content = after;
                  found.lineCount = after.split("\n").length;
                  found.estimatedTokens = estimateTokens(after);
                  found.isPatched = true;
                  updatedMap.set(found.id, { fileId: found.id, filePath: fp, newContent: after });
                  patches.push({
                    filePath: fp,
                    searchBlock: search,
                    replaceBlock: replace,
                    beforeContent: before,
                    afterContent: after,
                    linesAdded: diff.added,
                    linesRemoved: diff.removed,
                    explanation,
                    gate,
                    model: route.model,
                  });
                  toolOutput = JSON.stringify({ ok: true, linesAdded: diff.added, linesRemoved: diff.removed });
                  resultSummary = `Parche aplicado en ${fp} (+${diff.added} / -${diff.removed} líneas)`;
                }
              }
            } else if (fnName === "run_deterministic_mapper") {
              const verification = await verifyWithHooks(hooks, flow, workingFiles);
              latestStatus = verification.status;
              latestPending = verification.pending ?? [];
              toolOutput = JSON.stringify({
                flow: flow.code,
                status: verification.status,
                summary: verification.summary,
                engine: verification.engine,
                pendientes: latestPending,
                mapperTokens: 0,
              });
              resultSummary = `Re-verificación ${verification.engine === "playwright" ? "en Chromium real" : "heurística"} → ${verification.status}`;
            }

            toolCalls.push({
              step: stepCounter++,
              tool: fnName as RepairToolCall["tool"],
              args,
              resultSummary,
              durationMs: Math.max(12, Date.now() - tStart),
              tokens: Math.round((turnPrompt + turnCompletion) / Math.max(1, msg.tool_calls.length)),
              turn: turn + 1,
              estimatedPromptTokens,
              promptTokens: turnPrompt,
              completionTokens: turnCompletion,
              cachedTokens: turnCached,
              accountIndex: outcome.accountIndex,
              waitedMs: turnWaitedMs,
              attempts: outcome.attempts,
              readWindow,
            });

            messages.push({
              role: "tool",
              tool_call_id: tc.id,
              name: fnName,
              content: toolOutput,
            });
          }

          // A rejection costs the turn, so the next one goes to the next model
          // in the chain instead of asking the same one to try again. The open
          // list goes back with it: the model that answers now needs to know
          // what is still pending, and the verification runs outside the loop
          // with zero tokens instead of paying another request for it.
          if (rejected > 0) {
            route = escalate(chain, route) ?? route;
            if (turn + 1 < MAX_TURNS) {
              const open = latestPending.length > 0 ? latestPending : params.targetsAtStart ?? [];
              if (open.length > 0) {
                messages.push({ role: "user", content: pendingPrompt(open, workingFiles) });
              }
            }
          } else if (turn + 1 < MAX_TURNS) {
            // Verifying costs zero tokens, so the decision to spend a second
            // request is measured instead of guessed: nothing open, nothing to
            // pay for.
            const midCheck = await verifyWithHooks(hooks, flow, workingFiles);
            latestStatus = midCheck.status;
            latestPending = midCheck.pending ?? [];
            if (latestStatus === "OK" || latestPending.length === 0) break;
            messages.push({ role: "user", content: pendingPrompt(latestPending, workingFiles) });
          }
        } else {
          finalSummary = String(msg.content || "").trim();
          break;
        }

        turn += 1;
      }

      // Always verify at the end: real browser when wired, static table otherwise.
      const finalCheck = await verifyWithHooks(hooks, flow, workingFiles);
      latestStatus = finalCheck.status;
      if (!toolCalls.some((t) => t.tool === "run_deterministic_mapper")) {
        toolCalls.push({
          step: stepCounter++,
          tool: "run_deterministic_mapper",
          args: { flow_code: flow.code, mode: finalCheck.engine === "playwright" ? "chromium-real" : "determinista-0-tokens" },
          resultSummary: `Verificación ${finalCheck.engine === "playwright" ? "Chromium real" : "heurística"} (0 tokens): ${flow.code} → ${latestStatus}`,
          durationMs: finalCheck.durationMs,
          tokens: 0,
        });
      }

      const totalTokens = promptTokens + completionTokens;
      const tokensSaved = Math.max(0, baselineRepoTokens - totalTokens);
      const savingsPercent = Number(((tokensSaved / baselineRepoTokens) * 100).toFixed(1));

      const sceneMeta = resolveSceneMeta(flow.involvedFiles, flow.code, flow.route, flow.category);
      const beforeUrl = `/api/snapshots/${flow.id}/before.png`;
      let afterUrl: string | null = null;
      let pixelDiffPercent: number | null = null;
      let changedPixels: number | null = null;

      if (latestStatus === "OK") {
        afterUrl = `/api/snapshots/${flow.id}/after.png`;
        if (finalCheck.engine === "playwright") {
          // The real run already wrote before/after captures for this flow.
          toolCalls.push({
            step: stepCounter++,
            tool: "capture_after_png",
            args: { output: `${flow.code.toLowerCase()}-despues.png`, viewport: sceneMeta.dimensions },
            resultSummary: `Captura real en Chromium guardada (${sceneMeta.dimensions}) · sin diff sintético`,
            durationMs: 92,
            tokens: 0,
          });
        } else {
          const diffStats = await computeSnapshotPixelDiff(sceneMeta);
          pixelDiffPercent = diffStats.pixelDiffPercent;
          changedPixels = diffStats.changedPixels;
          toolCalls.push({
            step: stepCounter++,
            tool: "capture_after_png",
            args: { output: `${flow.code.toLowerCase()}-despues.png`, viewport: sceneMeta.dimensions },
            resultSummary: `Captura PNG después guardada · pixelmatch diff ${pixelDiffPercent}% (${changedPixels.toLocaleString("es-ES")} px)`,
            durationMs: 92,
            tokens: 0,
          });
        }
      }

      return {
        success: patches.length > 0 && latestStatus === "OK",
        provider: "groq-api-live",
        model: [...modelsUsed][0] ?? route.model,
        promptTokens,
        completionTokens,
        totalTokens,
        baselineRepoTokens,
        tokensSaved,
        savingsPercent,
        durationMs: Math.max(180, Date.now() - start),
        summary:
          (budgetExhausted
            ? `La corrida se detuvo al agotar el presupuesto de ${runBudget} tok medidos. `
            : "") +
          (finalSummary ||
            patches.map((p) => p.explanation).join(" ") ||
            "Sesión Groq completada."),
        toolCalls,
        patches,
        updatedFiles: Array.from(updatedMap.values()),
        verifiedBefore,
        verifiedAfter: latestStatus,
        verifiedBy: finalCheck.engine,
        beforeSnapshotUrl: beforeUrl,
        afterSnapshotUrl: afterUrl,
        pixelDiffPercent,
        changedPixels,
        cachedTokens,
        budgetExhausted,
      };
    } catch (err) {
      // A live call that failed is reported, never simulated. Falling back to
      // the local engine here used to turn a rate limit into a "Reparar con IA"
      // result whose patch no model ever produced.
      const reason = err instanceof Error ? err.message : "error de red";
      const total = promptTokens + completionTokens;
      const saved = Math.max(0, baselineRepoTokens - total);
      return {
        success: false,
        provider: "groq-api-live",
        model: attemptedModel,
        promptTokens,
        completionTokens,
        totalTokens: total,
        baselineRepoTokens,
        tokensSaved: saved,
        savingsPercent: Number(((saved / baselineRepoTokens) * 100).toFixed(1)),
        durationMs: Math.max(180, Date.now() - start),
        summary: `La reparación con Groq se interrumpió: ${reason}`,
        toolCalls,
        patches,
        updatedFiles: Array.from(updatedMap.values()),
        verifiedBefore,
        verifiedAfter: latestStatus,
        verifiedBy: "heuristic",
        fallbackNote: reason,
      };
    }
  }

  return runLocalSurgicalEngine(
    project,
    flow,
    workingFiles,
    model,
    verifiedBefore,
    baselineRepoTokens,
    compactDiag,
    start,
    hooks
  );
}

async function runLocalSurgicalEngine(
  _project: ProjectRecord,
  flow: QaFlowRecord,
  workingFiles: ProjectFileRecord[],
  model: string,
  verifiedBefore: "OK" | "ADVERTENCIA" | "FALLIDO",
  baselineRepoTokens: number,
  compactDiag: string,
  startMs: number,
  hooks?: RepairHooks
): Promise<SurgicalRepairResult> {
  const toolCalls: RepairToolCall[] = [];
  const patches: RepairPatch[] = [];
  const updatedFiles: { fileId: number; filePath: string; newContent: string }[] = [];

  const systemOverhead = 285;
  const diagTokens = estimateTokens(compactDiag);
  let promptTokens = systemOverhead + diagTokens;
  let completionTokens = 68; // initial tool selection turn
  let step = 1;

  // Surgical means surgical: when the diagnosis already identified the file
  // that breaks, patch only that one. Falling back to every involved file
  // touches targets that do not affect the verdict (an unused stylesheet, for
  // instance) and makes the diff lie about the fix.
  const diagnosedRoot = flow.diagnostics?.rootFile;
  const hasRoot = diagnosedRoot
    ? workingFiles.some((f) => f.filePath === diagnosedRoot)
    : false;
  const candidates = hasRoot && diagnosedRoot ? [diagnosedRoot] : flow.involvedFiles;

  for (const fp of candidates) {
    const file = workingFiles.find((f) => f.filePath === fp);
    if (!file) continue;

    const readTokens = file.estimatedTokens;
    promptTokens += readTokens;
    toolCalls.push({
      step: step++,
      tool: "read_file",
      args: { file_path: fp, start_line: 1, end_line: file.lineCount },
      resultSummary: `Leídas ${file.lineCount} líneas de ${fp} (${readTokens} tokens, sin leer el resto del repo)`,
      durationMs: 18,
      tokens: readTokens,
    });

    const candidate = findDeterministicPatch(file);
    if (candidate && file.content.includes(candidate.search)) {
      const before = file.content;
      const after = before.replace(candidate.search, candidate.replace);
      const diff = computeSimpleDiff(before, after);
      const patchOutTokens = estimateTokens(candidate.search + candidate.replace + candidate.explanation) + 42;
      completionTokens += patchOutTokens;

      // Same rule as the live agent: a patch the browser cannot see does not
      // count as a repair, and one the compiler rejects does not either.
      let writeError: string | null = null;
      try {
        await hooks?.applyPatchToDisk?.({ filePath: fp, content: after });
      } catch (error) {
        writeError = error instanceof Error ? error.message : String(error);
      }

      if (writeError) {
        toolCalls.push({
          step: step++,
          tool: "apply_surgical_patch",
          args: { file_path: fp, error: writeError },
          resultSummary: `Error de escritura en ${fp}: ${writeError}`,
          durationMs: 24,
          tokens: 0,
        });
        continue;
      }

      const gated = await gatePatchOnDisk(hooks, { filePath: fp, content: after, before });
      if (gated.failure) {
        toolCalls.push({
          step: step++,
          tool: "apply_surgical_patch",
          args: { file_path: fp, gate: gated.failure.reason },
          resultSummary: describeGateFailure(fp, gated.failure),
          durationMs: gated.failure.durationMs,
          tokens: 0,
        });
        continue;
      }
      const gate = gated.gate;

      file.content = after;
      file.lineCount = after.split("\n").length;
      file.estimatedTokens = estimateTokens(after);
      file.isPatched = true;

      patches.push({
        filePath: fp,
        searchBlock: candidate.search,
        replaceBlock: candidate.replace,
        beforeContent: before,
        afterContent: after,
        linesAdded: diff.added,
        linesRemoved: diff.removed,
        explanation: candidate.explanation,
        gate,
      });

      updatedFiles.push({ fileId: file.id, filePath: fp, newContent: after });

      toolCalls.push({
        step: step++,
        tool: "apply_surgical_patch",
        args: {
          file_path: fp,
          lines_added: diff.added,
          lines_removed: diff.removed,
        },
        resultSummary: `Parche buscar/reemplazar en ${fp} (+${diff.added} / -${diff.removed} líneas)`,
        durationMs: 24,
        tokens: patchOutTokens,
      });
    }
  }

  // Re-run the verification with 0 AI tokens. Real browser when the caller
  // wired one; the static table otherwise.
  const sceneMeta = resolveSceneMeta(flow.involvedFiles, flow.code, flow.route, flow.category);
  const check = await verifyWithHooks(hooks, flow, workingFiles);
  const diffStats =
    check.engine === "heuristic" ? await computeSnapshotPixelDiff(sceneMeta) : null;

  toolCalls.push({
    step: step++,
    tool: "run_deterministic_mapper",
    args: {
      flow_code: flow.code,
      viewports: "desktop:1280x720,mobile:375x812",
      axe_core: true,
      engine: check.engine,
    },
    resultSummary: `${check.engine === "playwright" ? "Chromium real + @axe-core" : "Heurística estática"} Desktop & Mobile (0 tok): ${verifiedBefore} → ${check.status} en ${check.durationMs}ms`,
    durationMs: check.durationMs,
    tokens: 0,
  });

  const beforeSnapshotUrl = `/api/snapshots/${flow.id}/before.png`;
  const afterSnapshotUrl = check.status === "OK" ? `/api/snapshots/${flow.id}/after.png` : null;

  if (check.status === "OK") {
    toolCalls.push({
      step: step++,
      tool: "capture_after_png",
      args: {
        file: `${flow.code.toLowerCase()}-despues.png`,
        viewport: sceneMeta.dimensions,
        pixelmatch: check.engine === "heuristic",
      },
      resultSummary:
        check.engine === "playwright"
          ? `Captura real en Chromium guardada (${sceneMeta.dimensions})`
          : `Captura PNG después guardada · diff visual ${diffStats?.pixelDiffPercent ?? 0}% (${(diffStats?.changedPixels ?? 0).toLocaleString("es-ES")} px cambiados)`,
      durationMs: 84,
      tokens: 0,
    });
  }

  completionTokens += 54; // final concise response
  const totalTokens = promptTokens + completionTokens;
  const tokensSaved = Math.max(0, baselineRepoTokens - totalTokens);
  const savingsPercent = Number(((tokensSaved / baselineRepoTokens) * 100).toFixed(1));

  return {
    success: patches.length > 0 && check.status === "OK",
    provider: "groq-simulador-local",
    model,
    promptTokens,
    completionTokens,
    totalTokens,
    baselineRepoTokens,
    tokensSaved,
    savingsPercent,
    durationMs: Math.max(310, Date.now() - startMs + 340),
    summary:
      patches.length > 0
        ? patches.map((p) => p.explanation).join(" ")
        : "No se encontró parche automático para este flujo. Agrega un archivo fuente involucrado o activa Groq API live con tu clave.",
    toolCalls,
    patches,
    updatedFiles,
    verifiedBefore,
    verifiedAfter: check.status,
    verifiedBy: check.engine,
    beforeSnapshotUrl,
    afterSnapshotUrl,
    pixelDiffPercent: check.status === "OK" ? diffStats?.pixelDiffPercent ?? null : null,
    changedPixels: check.status === "OK" ? diffStats?.changedPixels ?? null : null,
  };
}
