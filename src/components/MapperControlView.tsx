"use client";

import React, { useState, useSyncExternalStore } from "react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  Eye,
  Cpu,
  FileCode2,
  ExternalLink,
  Globe,
  Monitor,
  Pencil,
  Play,
  Plus,
  Save,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { StatusPill } from "@/components/StatusPill";
import { skipReasonLabel } from "@/lib/discovery/labels";
import { ScreenshotCompare } from "@/components/ScreenshotCompare";
import { FindingEvidenceGallery } from "@/components/FindingEvidenceGallery";
import type {
  FlowStep,
  ProjectFileRecord,
  ProjectRecord,
  QaFlowRecord,
} from "@/components/types";

interface MapperControlViewProps {
  project: ProjectRecord;
  flows: QaFlowRecord[];
  files: ProjectFileRecord[];
  selectedFlowId: number | null;
  onSelectFlow: (id: number) => void;
  onSaveFlow: (
    flowId: number,
    payload: {
      name: string;
      route: string;
      businessRule: string;
      steps: FlowStep[];
      rerun?: boolean;
    }
  ) => Promise<void>;
  onCreateFlow: (payload: {
    name: string;
    category: "happy_path" | "validation" | "navigation" | "visual" | "custom";
    route: string;
    businessRule: string;
    involvedFiles: string[];
    steps: FlowStep[];
  }) => Promise<void>;
  onDeleteFlow: (flowId: number) => Promise<void>;
  onRerunSingleFlow: (flowId: number) => Promise<void>;
  onSendToRepair: (flowId: number) => void;
  onEditUrls?: () => void;
  mapLogs: string[] | null;
  onDismissLogs: () => void;
  isMapping: boolean;
}

/**
 * In-progress edit of the selected flow. It is stored as a delta tagged with
 * the flow version it was started from, so switching flows (or re-mapping the
 * current one) discards it without an effect.
 */
interface FlowDraft {
  flowKey: string;
  name: string;
  route: string;
  rule: string;
  steps: FlowStep[];
  editing: boolean;
}

/**
 * The date is formatted on the client only. The server renders in its own
 * timezone (UTC), so formatting during SSR showed a time three hours in the past
 * and `suppressHydrationWarning` froze it there: the reviewer read "17:34" for a
 * run made at 20:34 and concluded nothing had run.
 *
 * `useSyncExternalStore` is the hydration-safe way to ask "are we on the client?":
 * the server snapshot is false, the client snapshot true, and React re-renders
 * after mount instead of warning about mismatched HTML.
 */
const subscribeToNothing = () => () => {};
function LastRunAt({ value }: { value: Date | string }) {
  const hydrated = useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false
  );
  if (!hydrated) return null;
  const text = new Date(value).toLocaleString("es-ES", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  return <span className="font-mono text-[10px] text-slate-500">última corrida {text}</span>;
}

const ACTION_LABELS: Record<FlowStep["action"], string> = {
  goto: "goto",
  fill: "fill",
  click: "click",
  select: "select",
  hover: "hover",
  scroll: "scroll",
  press: "press",
  assert_text: "assert",
  assert_network: "net",
  assert_visual: "visual",
  inspect: "inspect",
  discover: "discover",
};

const DISCOVERY_OUTCOME_LABELS: Record<string, string> = {
  tested: "probado",
  "no-effect": "sin efecto",
  budget: "cortado por presupuesto",
  absent: "no se reprodujo",
  unactionable: "control tapado: no se pudo actuar",
  unverified: "no se re-probó",
  "not-safe": "no seguro",
  touch: "hover en touch",
  "not-applicable": "no aplica",
  navigation: "navegó fuera de la ruta",
  repeat: "serie cortada",
};

/**
 * The UI must say what was NOT probed. A count of three hovers means nothing
 * when the CSS declares twenty.
 */
function DiscoveryPanel({
  report,
}: {
  report: NonNullable<QaFlowRecord["diagnostics"]["discovery"]>;
}) {
  const groups = [
    { key: "tested", label: "Probados" },
    { key: "no-effect", label: "Sin efecto" },
    { key: "budget", label: "Cortados por presupuesto" },
  ];
  return (
    <div className="rounded-lg border border-indigo-500/20 bg-indigo-500/[0.04] px-4 py-3">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="text-xs font-medium text-indigo-200">Descubrimiento automático</span>
        {groups.map((group) => (
          <span key={group.key} className="font-mono text-[11px] text-slate-400">
            {group.label}: {report.items.filter((item) => item.outcome === group.key).length}
          </span>
        ))}
        {report.budgetExhausted && (
          <span className="font-mono text-[11px] text-amber-300">reloj agotado</span>
        )}
      </div>
      <ul className="space-y-1">
        {report.items.map((item, index) => (
          <li
            key={`${item.selector}-${item.viewport}-${index}`}
            className="font-mono text-[11px] text-slate-400"
          >
            <span className="text-slate-300">{item.viewport}</span> · {item.kind} ·{" "}
            <code className="text-emerald-300/90">{item.selector}</code> ·{" "}
            {DISCOVERY_OUTCOME_LABELS[item.outcome] ?? item.outcome}
            {item.offenderSelector ? ` · offender ${item.offenderSelector}` : ""}
            {item.filePath ? ` · ${item.filePath}${item.line ? `:${item.line}` : ""}` : ""}
          </li>
        ))}
      </ul>
    </div>
  );
}

const CATEGORY_LABELS: Record<string, string> = {
  happy_path: "Happy Path",
  validation: "Validación",
  navigation: "Navegación",
  visual: "Visual / CSS",
  custom: "Humano",
};

export function MapperControlView({
  project,
  flows,
  files,
  selectedFlowId,
  onSelectFlow,
  onSaveFlow,
  onCreateFlow,
  onDeleteFlow,
  onRerunSingleFlow,
  onSendToRepair,
  onEditUrls,
  mapLogs,
  onDismissLogs,
  isMapping,
}: MapperControlViewProps) {
  const [statusFilter, setStatusFilter] = useState<"ALL" | "FALLIDO" | "ADVERTENCIA" | "OK">("ALL");
  const [detailTab, setDetailTab] = useState<"steps" | "ui_mobile" | "diagnostics">("steps");
  const [saving, setSaving] = useState(false);
  const [runningSingle, setRunningSingle] = useState(false);
  const [showNewFlow, setShowNewFlow] = useState(false);

  const selectedFlow = flows.find((f) => f.id === selectedFlowId) ?? flows[0] ?? null;

  // Draft editing state. Everything below falls back to the selected record
  // whenever the draft is absent or was started from a different version.
  const flowKey = selectedFlow ? `${selectedFlow.id}:${selectedFlow.updatedAt}` : "";
  const [draft, setDraft] = useState<FlowDraft | null>(null);
  const activeDraft = draft && draft.flowKey === flowKey ? draft : null;

  const draftName = activeDraft?.name ?? selectedFlow?.name ?? "";
  const draftRoute = activeDraft?.route ?? selectedFlow?.route ?? "";
  const draftRule = activeDraft?.rule ?? selectedFlow?.businessRule ?? "";
  const draftSteps = activeDraft?.steps ?? selectedFlow?.steps ?? [];
  const editing = activeDraft?.editing ?? false;

  const patchDraft = (patch: Partial<Omit<FlowDraft, "flowKey">>) => {
    setDraft({
      flowKey,
      name: draftName,
      route: draftRoute,
      rule: draftRule,
      steps: draftSteps,
      editing,
      ...patch,
    });
  };

  const updateDraftSteps = (update: (prev: FlowStep[]) => FlowStep[]) => {
    setDraft((current) => {
      const base =
        current && current.flowKey === flowKey
          ? current
          : { flowKey, name: draftName, route: draftRoute, rule: draftRule, steps: draftSteps, editing };
      return { ...base, steps: update(base.steps) };
    });
  };

  // New flow modal draft
  const [newName, setNewName] = useState("");
  const [newRoute, setNewRoute] = useState("/");
  const [newCategory, setNewCategory] = useState<"happy_path" | "validation" | "navigation" | "visual" | "custom">("custom");
  const [newSelector, setNewSelector] = useState('[data-testid="submit-btn"]');
  const [newValue, setNewValue] = useState("");
  const [newRule, setNewRule] = useState("");
  const [newFile, setNewFile] = useState("");
  const [creatingFlow, setCreatingFlow] = useState(false);

  const effectiveNewFile = newFile || files[0]?.filePath || "";

  const filteredFlows = flows.filter((f) =>
    statusFilter === "ALL" ? true : f.status === statusFilter
  );

  const failCount = flows.filter((f) => f.status === "FALLIDO").length;
  const warnCount = flows.filter((f) => f.status === "ADVERTENCIA").length;
  const okCount = flows.filter((f) => f.status === "OK").length;

  const updateStep = (idx: number, patch: Partial<FlowStep>) => {
    updateDraftSteps((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  const moveStep = (idx: number, dir: -1 | 1) => {
    const next = idx + dir;
    if (next < 0 || next >= draftSteps.length) return;
    updateDraftSteps((prev) => {
      const copy = [...prev];
      [copy[idx], copy[next]] = [copy[next], copy[idx]];
      return copy.map((s, i) => ({ ...s, order: i + 1 }));
    });
  };

  const addStep = () => {
    updateDraftSteps((prev) => [
      ...prev,
      {
        id: `s-${Date.now()}`,
        order: prev.length + 1,
        action: "fill",
        selector: '[data-testid="campo-nuevo"]',
        selectorStrategy: "data-testid",
        label: "Nuevo paso de negocio",
        value: "",
        heuristicRule: "regla:humano",
        expected: "",
        status: "OK",
        durationMs: 85,
      },
    ]);
  };

  const removeStep = (idx: number) => {
    if (draftSteps.length <= 1) return;
    updateDraftSteps((prev) =>
      prev.filter((_, i) => i !== idx).map((s, i) => ({ ...s, order: i + 1 }))
    );
  };

  const handleSave = async (rerun: boolean) => {
    if (!selectedFlow) return;
    setSaving(true);
    try {
      await onSaveFlow(selectedFlow.id, {
        name: draftName.trim() || selectedFlow.name,
        route: draftRoute.trim() || selectedFlow.route,
        businessRule: draftRule.trim(),
        steps: draftSteps,
        rerun,
      });
      patchDraft({ editing: false });
    } finally {
      setSaving(false);
    }
  };

  const handleRerunSingle = async () => {
    if (!selectedFlow) return;
    setRunningSingle(true);
    try {
      await onRerunSingleFlow(selectedFlow.id);
    } finally {
      setRunningSingle(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreatingFlow(true);
    try {
      const route = newRoute.startsWith("/") ? newRoute.trim() : `/${newRoute.trim()}`;
      const steps: FlowStep[] = [
        {
          id: "s1",
          order: 1,
          action: "goto",
          selector: route,
          selectorStrategy: "url",
          label: `Abrir ${route}`,
          value: `${project.baseUrl.replace(/\/$/, "")}${route}`,
          status: "OK",
          durationMs: 95,
        },
        {
          id: "s2",
          order: 2,
          action: newValue.trim() ? "fill" : "click",
          selector: newSelector.trim() || '[data-testid="accion"]',
          selectorStrategy: newSelector.startsWith("#") ? "id" : "data-testid",
          label: newValue.trim() ? "Completar valor de negocio" : "Ejecutar acción",
          value: newValue.trim(),
          heuristicRule: "regla:humano",
          expected: "DOM actualizado sin errores JS",
          status: "OK",
          durationMs: 110,
        },
      ];
      await onCreateFlow({
        name: newName.trim(),
        category: newCategory,
        route,
        businessRule: newRule.trim(),
        involvedFiles: effectiveNewFile ? [effectiveNewFile] : [],
        steps,
      });
      setShowNewFlow(false);
      setNewName("");
      setNewValue("");
      setNewRule("");
    } finally {
      setCreatingFlow(false);
    }
  };

  const savingsPct =
    selectedFlow && selectedFlow.estimatedRepairTokens > 0 && project.totalRepoTokens > 0
      ? Math.max(
          0,
          ((project.totalRepoTokens - selectedFlow.estimatedRepairTokens) /
            project.totalRepoTokens) *
            100
        ).toFixed(1)
      : null;

  // The evidence pair follows the viewport where the defect was measured. A
  // hover-only overflow has identical mobile frames, so mobile would show two
  // clean pictures next to a FALLIDO verdict.
  const evidenceViewport =
    selectedFlow?.diagnostics.visualEvidence?.viewport === "desktop" ? "desktop" : "mobile";

  return (
    <div className="space-y-4">
      {/* Optional Live Layer 1 Log Drawer after running deterministic map */}
      {mapLogs && mapLogs.length > 0 && (
        <div className="rounded-xl border border-emerald-500/25 bg-[#0A1110] px-4 py-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-300">
              <Terminal className="h-3.5 w-3.5" />
              <span>Ejecución Capa 1 completada · 0 tokens IA consumidos</span>
            </div>
            <button
              onClick={onDismissLogs}
              aria-label="Cerrar log de mapeo"
              className="rounded p-1 text-slate-400 transition hover:bg-white/5 hover:text-slate-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="space-y-0.5 font-mono text-[11px] leading-relaxed text-slate-300">
            {mapLogs.map((line, i) => (
              <div key={i} className={line.includes("FALLIDO") ? "text-red-300" : line.includes("ADVERTENCIA") ? "text-amber-300" : line.includes("0 tokens") ? "text-emerald-300/90" : "text-slate-400"}>
                {line}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Split Workbench */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left Flow Index Rail */}
        <aside className="lg:col-span-4 flex flex-col rounded-xl border border-[#1F2533] bg-[#11151D] overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#1E2432] px-4 py-3">
            <div>
              <h2 className="text-sm font-medium text-slate-100">Flujos detectados</h2>
              <p className="font-mono text-[11px] text-slate-500 truncate max-w-[200px]">
                {project.rootPath}
              </p>
            </div>
            <button
              onClick={() => setShowNewFlow(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-[#283144] bg-[#171C27] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-emerald-500/40 hover:text-emerald-200"
            >
              <Plus className="h-3.5 w-3.5" />
              Flujo
            </button>
          </div>

          {/* Crisp Status Filters */}
          <div className="flex items-center gap-1 border-b border-[#1C2230] px-3 py-2 text-[11px]">
            {(
              [
                { key: "ALL", label: "Todos", count: flows.length },
                { key: "FALLIDO", label: "Fallidos", count: failCount },
                { key: "ADVERTENCIA", label: "Alertas", count: warnCount },
                { key: "OK", label: "OK", count: okCount },
              ] as const
            ).map((item) => {
              const active = statusFilter === item.key;
              return (
                <button
                  key={item.key}
                  onClick={() => setStatusFilter(item.key)}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition tabular-nums ${
                    active
                      ? "bg-[#1D2433] text-slate-100"
                      : "text-slate-400 hover:bg-white/[0.03] hover:text-slate-200"
                  }`}
                >
                  <span>{item.label}</span>
                  <span className="font-mono text-[10px] text-slate-500">{item.count}</span>
                </button>
              );
            })}
          </div>

          {/* Flow Rows */}
          <div className="divide-y divide-[#1A202D] max-h-[580px] overflow-y-auto">
            {filteredFlows.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-slate-500">
                No hay flujos en este estado.
              </div>
            ) : (
              filteredFlows.map((flow) => {
                const isSelected = selectedFlow?.id === flow.id;
                return (
                  <button
                    key={flow.id}
                    onClick={() => onSelectFlow(flow.id)}
                    className={`w-full text-left px-4 py-3.5 transition border-l-2 ${
                      isSelected
                        ? "border-l-emerald-400 bg-[#171D29]"
                        : "border-l-transparent hover:bg-white/[0.025]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-[11px] font-medium text-slate-400">
                          {flow.code}
                        </span>
                        {flow.humanEdited && (
                          <span className="rounded bg-indigo-500/12 px-1.5 py-0.5 font-mono text-[9px] text-indigo-300">
                            editado
                          </span>
                        )}
                        {flow.diagnostics?.engine === "heuristic" && (
                          <span
                            title={
                              flow.diagnostics.fallbackReason ??
                              "Veredicto heurístico sin navegador: no es una medición real."
                            }
                            className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[9px] text-amber-300"
                          >
                            heurístico
                          </span>
                        )}
                      </div>
                      <StatusPill status={flow.status} compact />
                    </div>
                    <p className="text-[13px] font-medium text-slate-100 leading-snug line-clamp-1">
                      {flow.name}
                    </p>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500 font-mono tabular-nums">
                      <span className="truncate">{flow.route}</span>
                      <span className="inline-flex items-center gap-2 shrink-0">
                        <span
                          title={`Mobile 375×812: ${flow.diagnostics?.mobileAudit?.status ?? "OK"}`}
                          className={`inline-flex items-center gap-0.5 text-[10px] ${
                            flow.diagnostics?.mobileAudit?.status === "OK"
                              ? "text-emerald-400/80"
                              : flow.diagnostics?.mobileAudit?.status === "ADVERTENCIA"
                                ? "text-amber-400"
                                : "text-red-400"
                          }`}
                        >
                          <Smartphone className="h-3 w-3" />
                        </span>
                        {(flow.diagnostics?.axeViolations?.length ?? 0) > 0 && (
                          <span className="text-[10px] text-amber-300/90">
                            axe:{flow.diagnostics.axeViolations!.length}
                          </span>
                        )}
                        <span>{flow.durationMs}ms</span>
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Spacious Detail & Human-in-the-Loop Studio */}
        <section className="lg:col-span-8 flex flex-col rounded-xl border border-[#1F2533] bg-[#11151D] overflow-hidden">
          {!selectedFlow ? (
            <div className="flex flex-1 items-center justify-center p-12 text-sm text-slate-500">
              Selecciona un flujo para inspeccionar o editar sus pasos.
            </div>
          ) : (
            <>
              {/* Detail Header */}
              <div className="border-b border-[#1E2432] px-6 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-slate-400">{selectedFlow.code}</span>
                      <StatusPill status={selectedFlow.status} />
                      <span className="text-xs text-slate-500">
                        {CATEGORY_LABELS[selectedFlow.category] ?? selectedFlow.category}
                      </span>
                      {selectedFlow.humanEdited && (
                        <span className="rounded border border-indigo-500/25 bg-indigo-500/10 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300">
                          Human-in-the-Loop
                        </span>
                      )}
                    </div>
                    <h3 className="text-lg font-semibold tracking-tight text-slate-50">
                      {selectedFlow.name}
                    </h3>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-slate-400 tabular-nums">
                      <span className="inline-flex items-center gap-1.5">
                        <Globe className="h-3.5 w-3.5 text-slate-500" />
                        {selectedFlow.route}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <FileCode2 className="h-3.5 w-3.5 text-slate-500" />
                        {selectedFlow.involvedFiles.join(", ") || "Sin archivo vinculado"}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] ${
                          (selectedFlow.diagnostics.desktopStatus ?? selectedFlow.status) === "OK"
                            ? "text-emerald-400"
                            : (selectedFlow.diagnostics.desktopStatus ?? selectedFlow.status) === "ADVERTENCIA"
                              ? "text-amber-300"
                              : "text-red-300"
                        }`}
                      >
                        <Monitor className="h-3 w-3" />
                        Desktop: {selectedFlow.diagnostics.desktopStatus ?? selectedFlow.status}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] ${
                          (selectedFlow.diagnostics.mobileAudit?.status ?? "OK") === "OK"
                            ? "text-emerald-400"
                            : selectedFlow.diagnostics.mobileAudit?.status === "ADVERTENCIA"
                              ? "text-amber-300"
                              : "text-red-300"
                        }`}
                      >
                        <Smartphone className="h-3 w-3" />
                        Mobile: {selectedFlow.diagnostics.mobileAudit?.status ?? "OK"}
                      </span>
                      {/* Which engine actually ran. Without this line the only
                          place that answered "real run or heuristic?" was the
                          API response. */}
                      {selectedFlow.diagnostics.heuristicNotes && (
                        <span className="inline-flex items-center gap-1 font-mono text-[10px] text-slate-500">
                          <Cpu className="h-3 w-3" />
                          {selectedFlow.diagnostics.heuristicNotes}
                        </span>
                      )}
                      {/* The panel shows the last persisted measurement, which is
                          the evidence; without its time it is impossible to tell a
                          fresh run from one from last week. */}
                      {selectedFlow.updatedAt && (
                        <LastRunAt value={selectedFlow.updatedAt} />
                      )}
                    </div>
                  </div>

                  {/* Primary Contextual Actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={handleRerunSingle}
                      disabled={runningSingle || isMapping}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#283144] bg-[#161B26] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-emerald-500/40 hover:text-emerald-200 disabled:opacity-50"
                      title="Re-ejecutar únicamente este flujo sin IA (0 tokens)"
                    >
                      <Play className="h-3.5 w-3.5 text-emerald-400" />
                      {runningSingle ? "Ejecutando..." : "Probar (0 tok)"}
                    </button>

                    {project.mode === "url" && onEditUrls && (
                      <button
                        type="button"
                        onClick={onEditUrls}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#283144] bg-[#161B26] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-emerald-500/40 hover:text-emerald-200"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Editar URLs
                      </button>
                    )}

                    {project.mode === "url" ? (
                      <span
                        title="Los proyectos de URL externa son solo diagnóstico: no se reparan ni se parchean."
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/[0.06] px-3 py-1.5 text-xs font-medium text-emerald-200"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Solo diagnóstico
                      </span>
                    ) : (
                      selectedFlow.status !== "OK" && (
                        <button
                          onClick={() => onSendToRepair(selectedFlow.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-1.5 text-xs font-medium text-white shadow-sm shadow-indigo-950/50 transition hover:bg-indigo-400"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          Reparar con IA
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      )
                    )}
                  </div>
                </div>

                {/* Focused Sub-tabs */}
                <div className="mt-4 flex items-center justify-between gap-3 border-t border-[#1A202D] pt-3">
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => setDetailTab("steps")}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                        detailTab === "steps"
                          ? "bg-[#1C2332] text-slate-100"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      Pasos y editor ({selectedFlow.steps.length})
                    </button>
                    <button
                      onClick={() => setDetailTab("ui_mobile")}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                        detailTab === "ui_mobile"
                          ? "bg-[#1C2332] text-slate-100"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      UI · PNG
                      {(selectedFlow.diagnostics.axeViolations?.length ?? 0) > 0 && (
                        <span className="rounded bg-amber-500/20 px-1.5 py-0.2 font-mono text-[10px] text-amber-300 tabular-nums">
                          {selectedFlow.diagnostics.axeViolations!.length}
                        </span>
                      )}
                    </button>
                    <button
                      onClick={() => setDetailTab("diagnostics")}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                        detailTab === "diagnostics"
                          ? "bg-[#1C2332] text-slate-100"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      Trazas
                      {selectedFlow.status !== "OK" && (
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            selectedFlow.status === "FALLIDO" ? "bg-red-400" : "bg-amber-400"
                          }`}
                        />
                      )}
                    </button>
                  </div>

                  {detailTab === "steps" && !editing && (
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => patchDraft({ editing: true })}
                        className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-white/5 hover:text-white"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Editar mapa
                      </button>
                      {flows.length > 1 && (
                        <button
                          onClick={() => onDeleteFlow(selectedFlow.id)}
                          aria-label="Eliminar flujo"
                          className="rounded-md p-1.5 text-slate-500 transition hover:bg-red-500/10 hover:text-red-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Detail Body */}
              <div className="p-6 space-y-5">
                {detailTab === "steps" ? (
                  <>
                    {/* Diagnostic callout bar when flow failed */}
                    {!editing && selectedFlow.status !== "OK" && (
                      <div
                        className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 ${
                          selectedFlow.status === "FALLIDO"
                            ? "border-red-500/25 bg-red-500/[0.06]"
                            : "border-amber-500/25 bg-amber-500/[0.06]"
                        }`}
                      >
                        <div className="space-y-0.5 max-w-xl">
                          <p
                            className={`text-xs font-medium ${
                              selectedFlow.status === "FALLIDO" ? "text-red-200" : "text-amber-200"
                            }`}
                          >
                            {selectedFlow.diagnostics.rootFile
                              ? `${selectedFlow.diagnostics.rootFile}:${selectedFlow.diagnostics.errorLine ?? 1}`
                              : "Incidencia detectada"}
                          </p>
                          <p className="text-xs text-slate-300 leading-relaxed">
                            {selectedFlow.diagnostics.summary}
                          </p>
                        </div>
                        {savingsPct && (
                          <div className="text-right font-mono tabular-nums shrink-0">
                            <div className="text-xs font-medium text-indigo-300">
                              ~{selectedFlow.estimatedRepairTokens.toLocaleString("es-ES")} tok
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {savingsPct}% menos que repo entero
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Business Rule Box */}
                    {editing ? (
                      <div className="grid grid-cols-1 gap-3 rounded-lg border border-[#263044] bg-[#0D1017] p-4 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-400">
                            Nombre del flujo
                          </label>
                          <input
                            value={draftName}
                            onChange={(e) => patchDraft({ name: e.target.value })}
                            className="w-full rounded-md border border-[#263044] bg-[#121722] px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-emerald-500/60"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-400">
                            Ruta web
                          </label>
                          <input
                            value={draftRoute}
                            onChange={(e) => patchDraft({ route: e.target.value })}
                            className="w-full rounded-md border border-[#263044] bg-[#121722] px-3 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-emerald-500/60"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-[11px] font-medium text-slate-400">
                            Regla de negocio específica (se incluye en `mapa-proyecto.json` y se envía a Groq si falla)
                          </label>
                          <textarea
                            rows={2}
                            value={draftRule}
                            onChange={(e) => patchDraft({ rule: e.target.value })}
                            placeholder="Ej: Para cupones porcentuales usar siempre `percentOff` redondeado a 2 decimales."
                            className="w-full rounded-md border border-[#263044] bg-[#121722] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 outline-none focus:border-emerald-500/60"
                          />
                        </div>
                      </div>
                    ) : (
                      selectedFlow.businessRule && (
                        <div className="rounded-lg border border-indigo-500/20 bg-indigo-500/[0.05] px-4 py-2.5 text-xs text-slate-300">
                          <span className="font-medium text-indigo-300">Regla de negocio: </span>
                          {selectedFlow.businessRule}
                        </div>
                      )
                    )}

                    {selectedFlow.diagnostics?.discovery && !editing && (
                      <DiscoveryPanel report={selectedFlow.diagnostics.discovery} />
                    )}

                    {/* Step List / Editable Step Rows */}
                    <div className="space-y-2">
                      {(editing ? draftSteps : selectedFlow.steps).map((step, idx) => (
                        <div
                          key={step.id}
                          className={`rounded-lg border transition ${
                            step.status === "FALLIDO" && !editing
                              ? "border-red-500/30 bg-red-500/[0.04]"
                              : step.status === "ADVERTENCIA" && !editing
                                ? "border-amber-500/30 bg-amber-500/[0.04]"
                                : "border-[#1E2534] bg-[#0D1017]"
                          } px-3.5 py-3`}
                        >
                          {editing ? (
                            <div className="space-y-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono text-[11px] text-slate-400">
                                  Paso #{idx + 1}
                                </span>
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => moveStep(idx, -1)}
                                    disabled={idx === 0}
                                    aria-label="Subir paso"
                                    className="rounded p-1 text-slate-400 hover:bg-white/5 disabled:opacity-30"
                                  >
                                    <ArrowUp className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => moveStep(idx, 1)}
                                    disabled={idx === draftSteps.length - 1}
                                    aria-label="Bajar paso"
                                    className="rounded p-1 text-slate-400 hover:bg-white/5 disabled:opacity-30"
                                  >
                                    <ArrowDown className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => removeStep(idx)}
                                    disabled={draftSteps.length <= 1}
                                    aria-label="Quitar paso"
                                    className="rounded p-1 text-slate-400 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-30"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                                <select
                                  value={step.action}
                                  onChange={(e) =>
                                    updateStep(idx, { action: e.target.value as FlowStep["action"] })
                                  }
                                  className="sm:col-span-3 rounded border border-[#252E42] bg-[#121722] px-2 py-1.5 font-mono text-xs text-slate-200 outline-none focus:border-emerald-500/60"
                                >
                                  <option value="goto">goto</option>
                                  <option value="fill">fill</option>
                                  <option value="click">click</option>
                                  <option value="select">select</option>
                                  <option value="hover">hover</option>
                                  <option value="scroll">scroll</option>
                                  <option value="press">press</option>
                                  <option value="assert_text">assert_text</option>
                                  <option value="assert_network">assert_network</option>
                                  <option value="assert_visual">assert_visual</option>
                                </select>
                                <input
                                  value={step.label}
                                  onChange={(e) => updateStep(idx, { label: e.target.value })}
                                  placeholder="Descripción del paso"
                                  className="sm:col-span-9 rounded border border-[#252E42] bg-[#121722] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-emerald-500/60"
                                />
                                <input
                                  value={step.selector}
                                  onChange={(e) => updateStep(idx, { selector: e.target.value })}
                                  placeholder='Selector estable (ej. [data-testid="email"])'
                                  className="sm:col-span-6 rounded border border-[#252E42] bg-[#121722] px-2.5 py-1.5 font-mono text-xs text-emerald-300 outline-none focus:border-emerald-500/60"
                                />
                                <input
                                  value={step.value}
                                  onChange={(e) => updateStep(idx, { value: e.target.value })}
                                  placeholder="Dato / valor heurístico"
                                  className="sm:col-span-6 rounded border border-[#252E42] bg-[#121722] px-2.5 py-1.5 font-mono text-xs text-slate-200 outline-none focus:border-emerald-500/60"
                                />
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex items-start gap-3 min-w-0">
                                <span
                                  className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-medium tabular-nums ${
                                    step.status === "FALLIDO"
                                      ? "bg-red-500/20 text-red-300"
                                      : step.status === "ADVERTENCIA"
                                        ? "bg-amber-500/20 text-amber-300"
                                        : step.status === "OMITIDO" || step.probeEffect === "none"
                                          ? "bg-slate-500/20 text-slate-400"
                                          : "bg-emerald-500/15 text-emerald-300"
                                  }`}
                                >
                                  {idx + 1}
                                </span>
                                <div className="min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="rounded bg-[#182030] px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-slate-300">
                                      {ACTION_LABELS[step.action]}
                                    </span>
                                    <span className="text-[13px] font-medium text-slate-100">
                                      {step.label}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px]">
                                    <code className="text-emerald-300/90">{step.selector}</code>
                                    {step.value && (
                                      <span className="text-slate-400">
                                        → <span className="text-slate-200">&ldquo;{step.value}&rdquo;</span>
                                      </span>
                                    )}
                                    {step.heuristicRule && (
                                      <span className="text-slate-500">{step.heuristicRule}</span>
                                    )}
                                  </div>
                                  {step.errorMsg && (
                                    <p className="font-mono text-[11px] text-red-300">
                                      {step.errorMsg}
                                    </p>
                                  )}
                                  {step.status === "OMITIDO" && !step.errorMsg && (
                                    <p className="font-mono text-[11px] text-slate-500">
                                      {skipReasonLabel(step.skipReason)}
                                    </p>
                                  )}
                                  {step.probeEffect === "none" && step.status !== "OMITIDO" && (
                                    <p className="font-mono text-[11px] text-slate-400">sin efecto</p>
                                  )}
                                  {step.matchNote && (
                                    <p className="font-mono text-[11px] text-slate-500">{step.matchNote}</p>
                                  )}
                                  {step.probe && (
                                    <p className="font-mono text-[11px] text-slate-500">
                                      probe {step.probe.kind} · {step.probe.source}
                                      {step.measurement?.offenderSelector
                                        ? ` · offender ${step.measurement.offenderSelector}`
                                        : ""}
                                    </p>
                                  )}
                                  {step.measurement &&
                                    (step.measurement.overflowPx > 0 ||
                                      step.measurement.seriousAxe > 0) && (
                                      <p className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-amber-300/90">
                                        {step.measurement.overflowPx > 0 && (
                                          <span>+{step.measurement.overflowPx}px overflow</span>
                                        )}
                                        {step.measurement.seriousAxe > 0 && (
                                          <span>axe:{step.measurement.seriousAxe}</span>
                                        )}
                                        <span className="text-slate-500">
                                          medido tras el paso · {step.measurement.viewport}
                                        </span>
                                      </p>
                                    )}
                                </div>
                              </div>
                              <span className="shrink-0 font-mono text-[11px] text-slate-500 tabular-nums">
                                {step.durationMs}ms
                              </span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* Edit Action Toolbar */}
                    {editing && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1E2432] pt-4">
                        <button
                          type="button"
                          onClick={addStep}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-[#303A52] px-3 py-1.5 text-xs text-slate-300 transition hover:border-emerald-500/50 hover:text-emerald-200"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Agregar paso
                        </button>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setDraft(null)}
                            className="rounded-lg px-3 py-1.5 text-xs text-slate-400 transition hover:text-slate-200"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleSave(false)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2C364C] bg-[#181F2C] px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:bg-[#20293A] disabled:opacity-50"
                          >
                            <Save className="h-3.5 w-3.5" />
                            Guardar en mapa
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleSave(true)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-medium text-[#06140E] transition hover:bg-emerald-400 disabled:opacity-50"
                          >
                            <Check className="h-3.5 w-3.5" />
                            {saving ? "Guardando..." : "Guardar y verificar (0 tok)"}
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                ) : detailTab === "ui_mobile" ? (
                  /* UI, @axe-core/playwright, Mobile 375x812 & Real Before/After PNG Captures */
                  <div className="space-y-5">
                    <ScreenshotCompare
                      flowCode={selectedFlow.code}
                      heading="Inicio y fin de la corrida"
                      labelBefore="inicio"
                      labelAfter="fin"
                      beforeUrl={`/api/snapshots/${selectedFlow.id}/before.png?viewport=${evidenceViewport}`}
                      afterUrl={
                        selectedFlow.diagnostics.visualEvidence?.hasAfterCapture
                          ? `/api/snapshots/${selectedFlow.id}/after.png?viewport=${evidenceViewport}`
                          : null
                      }
                      viewportLabel={selectedFlow.diagnostics.visualEvidence?.dimensions ?? "1280×720"}
                      pixelDiffPercent={selectedFlow.diagnostics.visualEvidence?.pixelDiffPercent ?? null}
                      changedPixels={selectedFlow.diagnostics.visualEvidence?.changedPixels ?? null}
                      captionBefore={selectedFlow.diagnostics.visualEvidence?.captionBefore}
                      captionAfter={selectedFlow.diagnostics.visualEvidence?.captionAfter}
                      compact
                    />

                    {/* The flow-level pair shows the whole page; each finding
                        gets its own crop so a visual change is seen, not just
                        described by a number. */}
                    <FindingEvidenceGallery
                      flowId={selectedFlow.id}
                      steps={selectedFlow.steps}
                      items={selectedFlow.diagnostics.discovery?.items ?? []}
                      evidence={selectedFlow.diagnostics.findingEvidence ?? []}
                    />

                    {/* Mobile 375x812 Verification Card */}
                    {selectedFlow.diagnostics.mobileAudit && (
                      <div className="rounded-lg border border-[#1E2534] bg-[#0D1017] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Smartphone className="h-4 w-4 text-emerald-400" />
                            <h4 className="text-xs font-medium text-slate-100">
                              Verificación Mobile ({selectedFlow.diagnostics.mobileAudit.viewport})
                            </h4>
                            <span className="font-mono text-[10px] text-slate-500">
                              {selectedFlow.diagnostics.mobileAudit.devicePreset}
                            </span>
                          </div>
                          <StatusPill status={selectedFlow.diagnostics.mobileAudit.status} compact />
                        </div>

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {selectedFlow.diagnostics.mobileAudit.checks.map((chk) => (
                            <div
                              key={chk.id}
                              className={`flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-[11px] ${
                                chk.pass
                                  ? "border-[#1C2434] bg-[#090C12]"
                                  : "border-amber-500/30 bg-amber-500/[0.06]"
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="text-slate-200 truncate">{chk.label}</div>
                                <div className="font-mono text-[10px] text-slate-500">{chk.library}</div>
                              </div>
                              <div className="text-right font-mono shrink-0 tabular-nums">
                                <div className={chk.pass ? "text-emerald-400" : "text-amber-300 font-medium"}>
                                  {chk.measured}
                                </div>
                                <div className="text-[9px] text-slate-600">{chk.expected}</div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* @axe-core/playwright Accessibility Report (0 tokens) */}
                    <div className="rounded-lg border border-[#1E2534] bg-[#0D1017] p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <ShieldCheck className="h-4 w-4 text-emerald-400" />
                          <h4 className="text-xs font-medium text-slate-100">
                            Auditoría <code className="font-mono text-emerald-300">@axe-core/playwright</code>
                          </h4>
                        </div>
                        <span className="font-mono text-[10px] text-slate-500">
                          WCAG 2.1 A/AA · 0 tokens IA
                        </span>
                      </div>

                      {!selectedFlow.diagnostics.axeViolations ||
                      selectedFlow.diagnostics.axeViolations.length === 0 ? (
                        <p className="text-xs text-emerald-400/90">
                          0 violaciones detectadas por AxeBuilder en Desktop (1280×720) y Mobile (375×812).
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {selectedFlow.diagnostics.axeViolations.map((v, i) => {
                            const pill =
                              v.impact === "critical"
                                ? "bg-red-500/15 text-red-300 border-red-500/30"
                                : v.impact === "serious"
                                  ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                                  : "bg-indigo-500/15 text-indigo-300 border-indigo-500/30";
                            return (
                              <div
                                key={`${v.ruleId}-${i}`}
                                className="rounded-lg border border-[#1E2536] bg-[#080B11] p-3 space-y-1.5"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-2 font-mono text-xs">
                                    <span className="font-semibold text-slate-100">{v.ruleId}</span>
                                    <span className={`rounded border px-1.5 py-0.5 text-[10px] ${pill}`}>
                                      {v.impact}
                                    </span>
                                    <span className="text-[10px] text-slate-500">{v.viewport}</span>
                                  </div>
                                  <a
                                    href={v.helpUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 font-mono text-[10px] text-slate-500 hover:text-emerald-300"
                                  >
                                    WCAG <ExternalLink className="h-2.5 w-2.5" />
                                  </a>
                                </div>
                                <p className="text-xs text-slate-300">{v.description}</p>
                                <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
                                  <code className="text-emerald-300">{v.selector}</code>
                                  <span className="text-slate-500">· {v.failureSummary}</span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  /* Diagnostics Tab */
                  <div className="space-y-5">
                    <div className="rounded-lg border border-[#1E2534] bg-[#0D1017] p-4 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-slate-300">Resumen del diagnóstico</span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {selectedFlow.diagnostics.errorType}
                        </span>
                      </div>
                      <p className="text-xs leading-relaxed text-slate-300">
                        {selectedFlow.diagnostics.summary}
                      </p>
                      {selectedFlow.diagnostics.errorSnippet && (
                        <pre className="mt-2 overflow-x-auto rounded border border-red-500/20 bg-[#080A0E] px-3 py-2 font-mono text-xs text-red-200">
                          {selectedFlow.diagnostics.rootFile}:{selectedFlow.diagnostics.errorLine} →{" "}
                          {selectedFlow.diagnostics.errorSnippet}
                        </pre>
                      )}
                    </div>

                    {/* Visual Inspection Card if present */}
                    {selectedFlow.diagnostics.visualIssue && (
                      <div className="rounded-lg border border-amber-500/25 bg-amber-500/[0.05] p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs font-medium text-amber-200">
                            <Eye className="h-4 w-4" />
                            <span>Fallo visual determinista (0 tokens · sin VLM)</span>
                          </div>
                          <span className="font-mono text-[11px] text-amber-300/80">
                            {selectedFlow.diagnostics.visualIssue.viewport}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
                          <div className="rounded border border-amber-500/15 bg-[#0A0D13] p-2.5">
                            <div className="text-[10px] text-slate-500">Selector</div>
                            <div className="mt-0.5 font-mono text-slate-200">
                              {selectedFlow.diagnostics.visualIssue.selector}
                            </div>
                          </div>
                          <div className="rounded border border-amber-500/15 bg-[#0A0D13] p-2.5">
                            <div className="text-[10px] text-slate-500">Esperado</div>
                            <div className="mt-0.5 font-mono text-emerald-300">
                              {selectedFlow.diagnostics.visualIssue.expected}
                            </div>
                          </div>
                          <div className="rounded border border-amber-500/15 bg-[#0A0D13] p-2.5">
                            <div className="text-[10px] text-slate-500">Medido</div>
                            <div className="mt-0.5 font-mono text-amber-300">
                              {selectedFlow.diagnostics.visualIssue.measured}
                            </div>
                          </div>
                        </div>
                        <p className="text-xs text-slate-300">
                          {selectedFlow.diagnostics.visualIssue.details}
                        </p>
                      </div>
                    )}

                    {/* Console & Network side-by-side */}
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      <div className="rounded-lg border border-[#1E2534] bg-[#0D1017] p-4">
                        <h4 className="mb-2.5 text-xs font-medium text-slate-300">
                          Consola / JS ({selectedFlow.diagnostics.consoleErrors.length})
                        </h4>
                        {selectedFlow.diagnostics.consoleErrors.length === 0 ? (
                          <p className="text-xs text-emerald-400/80">Sin errores ni alertas en consola.</p>
                        ) : (
                          <div className="space-y-2">
                            {selectedFlow.diagnostics.consoleErrors.map((err, i) => (
                              <div key={i} className="rounded bg-[#080A0E] p-2.5 font-mono text-[11px]">
                                <div className={err.level === "error" ? "text-red-300" : "text-amber-300"}>
                                  {err.message}
                                </div>
                                <div className="mt-1 text-[10px] text-slate-500">
                                  {err.source}:{err.line}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="rounded-lg border border-[#1E2534] bg-[#0D1017] p-4">
                        <h4 className="mb-2.5 text-xs font-medium text-slate-300">
                          Tráfico de red ({selectedFlow.diagnostics.networkEvents.length})
                        </h4>
                        {selectedFlow.diagnostics.networkEvents.length === 0 ? (
                          <p className="text-xs text-slate-500">Sin llamadas HTTP disparadas en este flujo.</p>
                        ) : (
                          <div className="space-y-2">
                            {selectedFlow.diagnostics.networkEvents.map((ev, i) => (
                              <div key={i} className="rounded bg-[#080A0E] p-2.5 font-mono text-[11px] space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-slate-200 truncate">
                                    <span className="text-slate-500">{ev.method}</span> {ev.url}
                                  </span>
                                  <span
                                    className={`shrink-0 tabular-nums ${
                                      ev.status >= 400 ? "text-red-400" : "text-emerald-400"
                                    }`}
                                  >
                                    {ev.status} · {ev.durationMs}ms
                                  </span>
                                </div>
                                {ev.payloadPreview && (
                                  <div className="truncate text-[10px] text-slate-500">
                                    {ev.payloadPreview}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* DOM Mutations */}
                    <div className="rounded-lg border border-[#1E2534] bg-[#0D1017] p-4">
                      <h4 className="mb-2.5 text-xs font-medium text-slate-300">
                        Mutaciones del DOM ({selectedFlow.diagnostics.domMutations.length})
                      </h4>
                      {selectedFlow.diagnostics.domMutations.length === 0 ? (
                        <p className="text-xs text-slate-500">Sin mutaciones relevantes registradas.</p>
                      ) : (
                        <div className="space-y-1.5 font-mono text-[11px]">
                          {selectedFlow.diagnostics.domMutations.map((m, i) => (
                            <div key={i} className="flex flex-wrap items-baseline justify-between gap-2 rounded bg-[#080A0E] px-3 py-2">
                              <div>
                                <span className="text-emerald-300/90">{m.target}</span>
                                <span className="text-slate-400"> — {m.summary}</span>
                              </div>
                              <span className="text-[10px] text-slate-600 tabular-nums">
                                +{m.timestampMs}ms
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {/* Add Human-defined Custom Flow Modal */}
      {showNewFlow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-xl border border-[#263044] bg-[#121620] p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-100">Nuevo flujo manual</h3>
                <p className="text-xs text-slate-400">
                  Agrega un caso de uso con reglas de negocio directamente en `mapa-proyecto.json`.
                </p>
              </div>
              <button
                onClick={() => setShowNewFlow(false)}
                className="rounded p-1 text-slate-400 hover:bg-white/5 hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreateSubmit} className="space-y-3.5 text-xs">
              <div>
                <label className="mb-1 block text-slate-400">Nombre del flujo</label>
                <input
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Ej: Validar cupón expirado con mensaje claro"
                  className="w-full rounded-lg border border-[#263044] bg-[#0B0E15] px-3 py-2 text-slate-100 outline-none focus:border-emerald-500/60"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-slate-400">Ruta</label>
                  <input
                    required
                    value={newRoute}
                    onChange={(e) => setNewRoute(e.target.value)}
                    placeholder="/checkout"
                    className="w-full rounded-lg border border-[#263044] bg-[#0B0E15] px-3 py-2 font-mono text-slate-100 outline-none focus:border-emerald-500/60"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-slate-400">Categoría</label>
                  <select
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value as typeof newCategory)}
                    className="w-full rounded-lg border border-[#263044] bg-[#0B0E15] px-3 py-2 text-slate-100 outline-none focus:border-emerald-500/60"
                  >
                    <option value="custom">Humano / Negocio</option>
                    <option value="happy_path">Happy Path</option>
                    <option value="validation">Validación</option>
                    <option value="navigation">Navegación</option>
                    <option value="visual">Visual / CSS</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-slate-400">Selector estable principal</label>
                  <input
                    value={newSelector}
                    onChange={(e) => setNewSelector(e.target.value)}
                    className="w-full rounded-lg border border-[#263044] bg-[#0B0E15] px-3 py-2 font-mono text-emerald-300 outline-none focus:border-emerald-500/60"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-slate-400">Valor de entrada (opcional)</label>
                  <input
                    value={newValue}
                    onChange={(e) => setNewValue(e.target.value)}
                    placeholder="EXPIRADO2025"
                    className="w-full rounded-lg border border-[#263044] bg-[#0B0E15] px-3 py-2 font-mono text-slate-100 outline-none focus:border-emerald-500/60"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Archivo fuente vinculado</label>
                <select
                  value={effectiveNewFile}
                  onChange={(e) => setNewFile(e.target.value)}
                  className="w-full rounded-lg border border-[#263044] bg-[#0B0E15] px-3 py-2 font-mono text-slate-200 outline-none focus:border-emerald-500/60"
                >
                  {files.map((f) => (
                    <option key={f.id} value={f.filePath}>
                      {f.filePath}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Regla de negocio (opcional)</label>
                <textarea
                  rows={2}
                  value={newRule}
                  onChange={(e) => setNewRule(e.target.value)}
                  placeholder="Define la expectativa exacta del dominio antes de reparar."
                  className="w-full rounded-lg border border-[#263044] bg-[#0B0E15] px-3 py-2 text-slate-100 outline-none focus:border-emerald-500/60"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewFlow(false)}
                  className="rounded-lg px-3.5 py-2 text-slate-400 hover:text-slate-100"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={creatingFlow}
                  className="rounded-lg bg-emerald-500 px-4 py-2 font-medium text-[#06140E] hover:bg-emerald-400 disabled:opacity-50"
                >
                  {creatingFlow ? "Guardando..." : "Crear flujo (0 tok)"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
