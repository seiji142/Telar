"use client";

import React, { useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Cpu,
  FileCode2,
  KeyRound,
  Lightbulb,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Wrench,
} from "lucide-react";
import { StatusPill, UnifiedDiffViewer } from "@/components/StatusPill";
import { ScreenshotCompare } from "@/components/ScreenshotCompare";
import { FindingEvidenceGallery } from "@/components/FindingEvidenceGallery";
import { FILE_WINDOW_TOKENS } from "@/lib/file-window";
import { runChipLabel } from "@/lib/repair-run-label";
import {
  abortMessage,
  formatElapsed,
  shouldGiveUp,
  type RepairAbortReason,
} from "@/lib/repair-run-clock";
import {
  GROQ_MODELS,
  type GroqModelId,
  type ProjectFileRecord,
  type ProjectRecord,
  type QaFlowRecord,
  type RepairRunRecord,
} from "@/components/types";

interface RepairAgentViewProps {
  project: ProjectRecord;
  flows: QaFlowRecord[];
  files: ProjectFileRecord[];
  repairs: RepairRunRecord[];
  targetFlowId: number | null;
  onSelectTargetFlow: (id: number) => void;
  groqEnvConfigured: boolean;
  groqSecondaryConfigured: boolean;
  /** Machine switch: the key and the explicit opt-in are present. */
  externalProviderConfigured: boolean;
  /** This project's flag; it only has an effect with the machine switch on. */
  allowExternalProvider: boolean;
  onToggleExternalProvider: (allow: boolean) => void;
  customGroqKey: string;
  onChangeGroqKey: (val: string) => void;
  selectedModel: GroqModelId;
  onChangeModel: (model: GroqModelId) => void;
  onRunRepair: (flowId: number, signal?: AbortSignal) => Promise<RepairRunRecord | null>;
  onRollback: (repairId: number) => Promise<void>;
  onGoToImprovements: () => void;
}

export function RepairAgentView({
  project,
  flows,
  files,
  repairs,
  targetFlowId,
  onSelectTargetFlow,
  groqEnvConfigured,
  groqSecondaryConfigured,
  externalProviderConfigured,
  allowExternalProvider,
  onToggleExternalProvider,
  customGroqKey,
  onChangeGroqKey,
  selectedModel,
  onChangeModel,
  onRunRepair,
  onRollback,
  onGoToImprovements,
}: RepairAgentViewProps) {
  const [running, setRunning] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [abortReason, setAbortReason] = useState<RepairAbortReason | null>(null);
  const controllerRef = React.useRef<AbortController | null>(null);

  // El reloj corre mientras el request está abierto: es lo que distingue
  // "sigue trabajando" de "se colgó". Al llegar al deadline se corta la espera.
  // El instante de arranque se toma acá, no en el handler: así el render sigue
  // siendo puro y el reloj no depende de cuándo se re-renderiza el componente.
  React.useEffect(() => {
    if (!running) return;
    const startedAt = Date.now();
    const tick = () => {
      const elapsed = Date.now() - startedAt;
      setElapsedMs(elapsed);
      if (shouldGiveUp(elapsed)) controllerRef.current?.abort("timeout");
    };
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [running]);

  // Irse de la pantalla no deja el request huérfano: se corta la espera.
  React.useEffect(() => () => controllerRef.current?.abort("manual"), []);
  const [revertingId, setRevertingId] = useState<number | null>(null);
  const [showKeyInput, setShowKeyInput] = useState(false);
  const [activeRepairId, setActiveRepairId] = useState<number | null>(null);

  if (project.mode === "url") {
    return (
      <div className="rounded-xl border border-[#1F2533] bg-[#11151D] p-6 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-emerald-400" />
          <h2 className="text-sm font-semibold text-slate-100">Solo diagnóstico</h2>
          <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
            URL externa
          </span>
        </div>
        <p className="max-w-2xl text-xs leading-relaxed text-slate-400">
          Este proyecto audita URLs externas: Telar mide el sitio en Chromium y recomienda mejoras,
          pero no ejecuta reparaciones ni escribe parches en disco.
        </p>
        <button
          type="button"
          onClick={onGoToImprovements}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-medium text-[#06140E] transition hover:bg-emerald-400"
        >
          <Lightbulb className="h-3.5 w-3.5" />
          Abrir Mejoras IA
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  const actionableFlows = flows.filter((f) => f.status !== "OK");
  const selectedFlow =
    actionableFlows.find((f) => f.id === targetFlowId) ?? actionableFlows[0] ?? null;

  const displayedRepair =
    repairs.find((r) => r.id === activeRepairId) ?? repairs[0] ?? null;
  // Cached prompt tokens do not count against the provider's rate limit, so the
  // panel shows them apart from the spend instead of folding them in.
  const cachedTokens = (displayedRepair?.toolCalls ?? []).reduce(
    (sum, call) => sum + (call.cachedTokens ?? 0),
    0
  );
  // The recheck is persisted with the flow, so it is here after a refresh too.
  const displayedFlow = flows.find((flow) => flow.id === displayedRepair?.flowId) ?? null;
  const probeRecheck = displayedFlow?.diagnostics.probeRecheck ?? null;

  const totalTokensConsumed = repairs.reduce((s, r) => s + r.totalTokens, 0);
  const totalTokensSaved = repairs.reduce((s, r) => s + r.tokensSaved, 0);
  const avgSavings =
    repairs.length > 0
      ? (repairs.reduce((s, r) => s + r.savingsPercent, 0) / repairs.length).toFixed(1)
      : "—";

  const selectedFilesDetail = selectedFlow
    ? files.filter((f) => selectedFlow.involvedFiles.includes(f.filePath))
    : [];

  // What the agent will aim at: each discovery finding with its selector, the
  // offender and the file:line. The flow summary alone ("1 mobile alert") made
  // it look like that was the only defect worth repairing.
  //
  // A failing declared step with no discovery item is a target too — the server
  // counts it that way (`remainingTargets`), and if the panel did not, the button
  // would say "nothing to repair" while the agent still had work.
  const repairTargets = [
    ...(selectedFlow?.diagnostics.discovery?.items ?? [])
      .filter((item) => item.finding === true || (item.finding === undefined && Boolean(item.offenderSelector)))
      .map((item) => {
        const step = selectedFlow?.steps.find((candidate) => candidate.id === item.stepId);
        return {
          stepId: item.stepId ?? item.selector,
          viewport: item.viewport,
          label: step?.label ?? item.selector,
          selector: item.selector,
          offender: item.offenderSelector ?? null,
          filePath: item.filePath ?? null,
          line: item.line ?? null,
        };
      }),
    // The mobile audit used to travel as a bare count; the offender now carries
    // the element, so the agent (and this list) have something to aim at.
    ...(selectedFlow?.diagnostics.tapTargetOffenders ?? []).map((target) => ({
      stepId: `tap-${target.selector}`,
      viewport: "mobile" as const,
      label: `Tap target ${target.selector} (${target.widthPx}×${target.heightPx}px)`,
      selector: target.selector,
      offender: null,
      filePath: target.filePath ?? null,
      line: target.line ?? null,
    })),
    // Static jsx-a11y findings are already located in the source: the panel
    // must list them or its button would say "nothing to repair" while the
    // server still has targets.
    ...(selectedFlow?.diagnostics.staticA11y ?? []).map((finding) => ({
      stepId: `static-a11y:${finding.filePath}:${finding.line}:${finding.ruleId}`,
      viewport: "desktop" as const,
      label: `${finding.ruleId.replace(/^jsx-a11y\//, "")}: ${finding.message}`,
      selector: `static-a11y:${finding.filePath}:${finding.line}:${finding.ruleId}`,
      offender: null,
      filePath: finding.filePath,
      line: finding.line,
    })),
  ];
  // The declared steps the flow still fails, minus the ones already listed.
  const seenSelectors = new Set(repairTargets.map((target) => target.selector));
  for (const step of selectedFlow?.steps ?? []) {
    if (step.status !== "ADVERTENCIA" && step.status !== "FALLIDO") continue;
    if (seenSelectors.has(step.selector)) continue;
    seenSelectors.add(step.selector);
    repairTargets.push({
      stepId: step.id,
      viewport: "mobile" as const,
      label: step.label,
      selector: step.selector,
      offender: null,
      filePath: null,
      line: null,
    });
  }
  const hasTargets = repairTargets.length > 0;

  const estimatedTokens = selectedFlow?.estimatedRepairTokens ?? 0;
  const repoBaseline = Math.max(project.totalRepoTokens, 12000);
  const estSavingsPct =
    estimatedTokens > 0
      ? Math.max(0, ((repoBaseline - estimatedTokens) / repoBaseline) * 100).toFixed(1)
      : "0";

  const handleRun = async () => {
    if (!selectedFlow) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setElapsedMs(0);
    setAbortReason(null);
    setRunning(true);
    try {
      const created = await onRunRepair(selectedFlow.id, controller.signal);
      if (created) {
        setActiveRepairId(created.id);
      }
    } catch (error) {
      // Only the wait was interrupted: the run itself may still finish on the
      // server, and the history is where that gets confirmed. `signal.aborted`
      // es la fuente de verdad: el rechazo del fetch no siempre llega como
      // DOMException, y comparar por tipo dejaba un rechazo sin manejar.
      if (controller.signal.aborted) {
        setAbortReason(controller.signal.reason === "timeout" ? "timeout" : "manual");
      } else {
        throw error;
      }
    } finally {
      setRunning(false);
      controllerRef.current = null;
    }
  };

  const handleCancel = () => {
    controllerRef.current?.abort("manual");
  };

  const handleRollback = async (id: number) => {
    setRevertingId(id);
    try {
      await onRollback(id);
    } finally {
      setRevertingId(null);
    }
  };

  const groqLive = groqEnvConfigured || customGroqKey.trim().length > 0;

  return (
    <div className="space-y-5">
      {/* Top Queue + Budget Preview Split */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: Failing Flows Queue ONLY */}
        <div className="lg:col-span-5 rounded-xl border border-[#1F2533] bg-[#11151D] overflow-hidden flex flex-col">
          <div className="flex items-center justify-between border-b border-[#1E2432] px-4 py-3">
            <div>
              <h2 className="text-sm font-medium text-slate-100">Cola bajo demanda</h2>
              <p className="text-[11px] text-slate-500">
                Solo flujos fallidos o con alerta · los OK nunca consumen tokens
              </p>
            </div>
            <span className="rounded-full bg-indigo-500/12 px-2 py-0.5 font-mono text-[11px] text-indigo-300 tabular-nums">
              {actionableFlows.length}
            </span>
          </div>

          <div className="divide-y divide-[#1A202D] flex-1">
            {actionableFlows.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
                <CheckCircle2 className="mb-2.5 h-8 w-8 text-emerald-400" />
                <p className="text-sm font-medium text-slate-100">Todo el proyecto está en OK</p>
                <p className="mt-1 max-w-xs text-xs text-slate-400">
                  Capa 3 permanece inactiva (0 tokens). Puedes revertir un parche abajo para volver a probar el ciclo completo.
                </p>
              </div>
            ) : (
              actionableFlows.map((fl) => {
                const active = selectedFlow?.id === fl.id;
                return (
                  <button
                    key={fl.id}
                    onClick={() => onSelectTargetFlow(fl.id)}
                    className={`w-full text-left px-4 py-3.5 transition border-l-2 ${
                      active
                        ? "border-l-indigo-400 bg-[#161B2A]"
                        : "border-l-transparent hover:bg-white/[0.025]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-mono text-[11px] text-slate-400">
                        {fl.code}
                        {fl.diagnostics?.engine === "heuristic" && (
                          <span
                            title={
                              fl.diagnostics.fallbackReason ??
                              "Veredicto heurístico sin navegador: no es una medición real."
                            }
                            className="ml-1.5 rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[9px] text-amber-300"
                          >
                            heurístico
                          </span>
                        )}
                      </span>
                      <StatusPill status={fl.status} compact />
                    </div>
                    <p className="text-[13px] font-medium text-slate-100">{fl.name}</p>
                    <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] text-slate-500 tabular-nums">
                      <span className="truncate max-w-[210px]">{fl.involvedFiles[0]}</span>
                      <span className="text-indigo-300">~{fl.estimatedRepairTokens.toLocaleString("es-ES")} tok</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Groq Surgical Context Packet & Trigger */}
        <div className="lg:col-span-7 rounded-xl border border-[#1F2533] bg-[#11151D] p-5 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-indigo-400" />
                <h3 className="text-sm font-medium text-slate-100">
                  Agente Groq · Tool Calling quirúrgico
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                onClick={() => setShowKeyInput((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] transition ${
                  groqLive
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    : "border-[#2A3347] bg-[#161C28] text-slate-300 hover:border-indigo-400/50"
                }`}
              >
                <KeyRound className="h-3 w-3" />
                {groqEnvConfigured
                  ? "GROQ_API_KEY activa (env)"
                  : customGroqKey.trim()
                    ? "Groq API conectada"
                    : "Modo simulador · Conectar Groq"}
              </button>
              {groqSecondaryConfigured && (
                <span
                  className="inline-flex items-center gap-1 rounded-full border border-emerald-500/20 bg-emerald-500/[0.06] px-2 py-1 font-mono text-[10px] text-emerald-300/90"
                  title="GROQ_API_KEY_2 configurada: se usa solo si la primera cuenta agotó su límite diario. Un límite por minuto falla también en la segunda."
                >
                  2ª clave lista
                </span>
              )}
              </div>
            </div>

            {showKeyInput && !groqEnvConfigured && (
              <div className="rounded-lg border border-indigo-500/25 bg-[#0C101A] p-3 space-y-1.5">
                <label className="block text-[11px] text-slate-300">
                  API Key de Groq opcional (se envía únicamente por HTTPS a tu ruta local <code className="font-mono text-indigo-300">/api/repairs/run</code> y no se guarda en BD)
                </label>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={customGroqKey}
                    onChange={(e) => onChangeGroqKey(e.target.value)}
                    placeholder="gsk_..."
                    className="flex-1 rounded-md border border-[#283249] bg-[#080B12] px-3 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-indigo-400"
                  />
                  {customGroqKey && (
                    <button
                      onClick={() => onChangeGroqKey("")}
                      className="rounded-md px-2.5 text-xs text-slate-400 hover:text-slate-100"
                    >
                      Limpiar
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Model selector */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {GROQ_MODELS.map((m) => {
                const active = selectedModel === m.id;
                return (
                  <button
                    key={m.id}
                    onClick={() => onChangeModel(m.id)}
                    className={`rounded-lg border px-2.5 py-2 text-left transition ${
                      active
                        ? "border-indigo-500/60 bg-indigo-500/12 text-slate-100"
                        : "border-[#1F2636] bg-[#0C1017] text-slate-400 hover:border-[#2F3A52] hover:text-slate-200"
                    }`}
                  >
                    <div className="text-[11px] font-medium leading-tight">{m.label}</div>
                    <div className="mt-0.5 text-[10px] text-slate-500 truncate">{m.tier}</div>
                  </button>
                );
              })}
            </div>

            {/* Per-project switch for the external provider. The machine still
                needs its own opt-in: neither switch works alone. */}
            <label
              className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-[11px] ${
                allowExternalProvider && externalProviderConfigured
                  ? "border-emerald-500/40 bg-emerald-500/[0.06] text-emerald-200"
                  : "border-[#1F2636] bg-[#0C1017] text-slate-400"
              }`}
            >
              <input
                type="checkbox"
                className="mt-0.5 accent-emerald-400"
                checked={allowExternalProvider}
                disabled={!externalProviderConfigured}
                onChange={(e) => onToggleExternalProvider(e.target.checked)}
              />
              <span>
                Permitir proveedor externo (Gemini) para este proyecto
                <span className="mt-0.5 block text-[10px] text-slate-500">
                  {externalProviderConfigured
                    ? "Segundo interruptor: la máquina ya está habilitada. El tier gratuito usa el código enviado para entrenar."
                    : "Apagado en esta máquina: faltan GEMINI_API_KEY o REPAIR_ALLOW_EXTERNAL_PROVIDER=true."}
                </span>
              </span>
            </label>

            {selectedFlow ? (
              <div className="space-y-3 rounded-lg border border-[#1E2534] bg-[#0B0E15] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-xs text-slate-200">
                    Paquete mínimo: {selectedFlow.code} · {selectedFlow.name}
                    {selectedFlow.diagnostics?.engine === "heuristic" && (
                      <span
                        title={
                          selectedFlow.diagnostics.fallbackReason ??
                          "Veredicto heurístico sin navegador: no es una medición real."
                        }
                        className="ml-2 rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[9px] text-amber-300"
                      >
                        heurístico · sin navegador
                      </span>
                    )}
                  </span>
                  <span
                    className="font-mono text-xs font-medium text-emerald-300 tabular-nums"
                    title="Previsión contra los archivos indexados. El consumo real lo informa la respuesta de Groq y se muestra en el historial."
                  >
                    {estSavingsPct}% menos que lo indexado
                  </span>
                </div>

                {/* Crisp token budget comparison bar */}
                <div className="space-y-1.5">
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#1B2230]">
                    <div
                      className="h-full rounded-full bg-indigo-400 transition-all duration-300"
                      style={{
                        width: `${Math.min(100, Math.max(3, (estimatedTokens / repoBaseline) * 100))}%`,
                      }}
                    />
                  </div>
                  <div className="flex justify-between font-mono text-[11px] text-slate-400 tabular-nums">
                    <span>
                      Contexto previsto:{" "}
                      <strong className="text-indigo-300">
                        ~{estimatedTokens.toLocaleString("es-ES")} tok
                      </strong>{" "}
                      ({selectedFilesDetail.length} de {project.totalFiles} archivos indexados)
                    </span>
                    <span>Indexado total: {repoBaseline.toLocaleString("es-ES")} tok</span>
                  </div>
                </div>

                {/* Files strictly whitelisted for tool calling */}
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {selectedFilesDetail.map((f) => (
                    <span
                      key={f.id}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#242D40] bg-[#121723] px-2 py-1 font-mono text-[11px] text-slate-300 tabular-nums"
                    >
                      <FileCode2 className="h-3 w-3 text-indigo-400" />
                      {f.filePath}
                      {f.estimatedTokens > FILE_WINDOW_TOKENS ? (
                        <span className="text-slate-500" title="El archivo completo no entra en una lectura: se pide por tramos.">
                          ({f.estimatedTokens.toLocaleString("es-ES")} tok →{" "}
                          {FILE_WINDOW_TOKENS.toLocaleString("es-ES")} por tramo)
                        </span>
                      ) : (
                        <span className="text-slate-500">({f.estimatedTokens} tok)</span>
                      )}
                    </span>
                  ))}
                </div>

                <p className="text-xs text-slate-400 leading-relaxed">
                  {selectedFlow.diagnostics.summary}
                </p>

                {repairTargets.length > 0 && (
                  <div className="rounded-md border border-amber-500/25 bg-amber-500/[0.05] px-3 py-2">
                    <p className="font-mono text-[10px] uppercase tracking-wide text-amber-300/90">
                      Qué se va a reparar
                    </p>
                    <ul className="mt-1.5 space-y-1">
                      {repairTargets.map((target) => (
                        <li
                          key={`${target.stepId}:${target.viewport}`}
                          className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[11px] text-slate-300"
                        >
                          <span className="font-medium">{target.label}</span>
                          <code className="font-mono text-[10px] text-emerald-300/90">{target.selector}</code>
                          {target.offender && target.offender !== target.selector && (
                            <span className="font-mono text-[10px] text-slate-500">
                              tapado por {target.offender}
                            </span>
                          )}
                          {target.filePath && (
                            <span className="font-mono text-[10px] text-slate-500">
                              {target.filePath}
                              {target.line ? `:${target.line}` : ""}
                            </span>
                          )}
                          <span className="font-mono text-[9px] uppercase text-slate-600">
                            {target.viewport}
                          </span>
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1.5 text-[10px] text-slate-500">
                      El agente recibe estos blancos con selector, offender y archivo:línea, no solo el resumen.
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-500/25 bg-emerald-500/[0.05] p-4 text-xs text-emerald-100">
                <div className="max-w-md space-y-1">
                  <div className="font-medium text-emerald-300">Proyecto en verde (Desktop + Mobile + axe-core)</div>
                  <p className="text-slate-300">
                    Capa 3A inactiva (0 tok). Es el momento ideal para activar Capa 3B y sugerir mejoras opcionales de código y UI/UX.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onGoToImprovements}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 font-medium text-[#06140E] hover:bg-emerald-400"
                >
                  <Lightbulb className="h-3.5 w-3.5" />
                  Abrir Mejoras IA
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1C2230] pt-4">
            <div className="flex items-center gap-1.5 font-mono text-[11px] text-slate-500">
              <Wrench className="h-3.5 w-3.5" />
              read → patch → axe+mobile → despues.png (0 tok)
            </div>
            <div className="flex items-center gap-2">
              {running && (
                <button
                  onClick={handleCancel}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#2A3347] bg-[#161C28] px-3 py-2 text-xs font-medium text-slate-300 transition hover:border-red-400/50 hover:text-red-300"
                >
                  <Square className="h-3 w-3" />
                  Cancelar
                </button>
              )}
              <button
                onClick={handleRun}
                disabled={!selectedFlow || running || !hasTargets}
                title={!hasTargets && selectedFlow ? "Este flujo no tiene hallazgos ni pasos fallidos: no hay qué reparar." : undefined}
                className="inline-flex items-center gap-2 rounded-lg bg-indigo-500 px-4 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {running
                  ? `Aplicando parche… ${formatElapsed(elapsedMs)}`
                  : selectedFlow && hasTargets
                    ? `Reparar ${selectedFlow.code} con IA`
                    : "Sin fallos por reparar"}
              </button>
            </div>
          </div>
          {abortReason && (
            <p className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2 text-[11px] leading-relaxed text-amber-200">
              {abortMessage(abortReason, elapsedMs)}
            </p>
          )}
        </div>
      </div>

      {/* Results & Diff Inspection + Exact Token History */}
      {repairs.length > 0 && (
        <div className="rounded-xl border border-[#1F2533] bg-[#11151D] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2432] px-5 py-3.5">
            <div>
              <h3 className="text-sm font-medium text-slate-100">
                Historial de reparaciones y consumo exacto de tokens
              </h3>
              <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                {repairs.length} ejecuciones · {totalTokensConsumed.toLocaleString("es-ES")} tokens consumidos ·{" "}
                <span className="text-emerald-400">
                  {totalTokensSaved.toLocaleString("es-ES")} evitados ({avgSavings}% ahorro medio)
                </span>
              </p>
            </div>
            {/* Selector chips when multiple repairs exist */}
            {repairs.length > 1 && (
              <div className="flex flex-wrap gap-1.5">
                {repairs.slice(0, 6).map((r) => (
                  <button
                    key={r.id}
                    onClick={() => setActiveRepairId(r.id)}
                    className={`rounded-md border px-2.5 py-1 font-mono text-[11px] transition ${
                      displayedRepair?.id === r.id
                        ? "border-indigo-500/50 bg-indigo-500/15 text-slate-100"
                        : "border-[#222A3A] text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {r.flowCode} {runChipLabel(r)}
                  </button>
                ))}
              </div>
            )}
          </div>

          {displayedRepair && (
            <div className="p-5 space-y-5">
              {/* Repair Header + Rollback */}
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-medium text-slate-200">
                      {displayedRepair.flowCode} · {displayedRepair.flowName}
                    </span>
                    <StatusPill status={displayedRepair.status} compact />
                    <span className="rounded bg-[#182030] px-2 py-0.5 font-mono text-[10px] text-slate-400">
                      {displayedRepair.model}
                    </span>
                    {cachedTokens > 0 && (
                      <span className="rounded bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                        caché {cachedTokens.toLocaleString("es-ES")} tok
                      </span>
                    )}
                    <span className="font-mono text-[10px] text-slate-500">
                      {displayedRepair.verifiedBefore} → {displayedRepair.verifiedAfter}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
                    {displayedRepair.summary}
                  </p>
                  {probeRecheck && (
                    <div
                      className={`mt-2 rounded-lg border px-3 py-2 text-xs ${
                        probeRecheck.resolved
                          ? "border-emerald-500/30 bg-emerald-500/[0.06] text-emerald-200"
                          : "border-amber-500/30 bg-amber-500/[0.06] text-amber-200"
                      }`}
                    >
                      <span className="font-mono text-[10px] uppercase tracking-wide opacity-70">
                        Probe re-medido
                      </span>
                      <p className="mt-1 font-mono text-[11px]">
                        {probeRecheck.selector} · {probeRecheck.viewport} · {probeRecheck.beforeOverflowPx}px →{" "}
                        {probeRecheck.afterOverflowPx}px
                      </p>
                      <p className="mt-0.5 text-[11px]">
                        {probeRecheck.resolved
                          ? probeRecheck.notReproduced
                            ? "El probe ya no reproduce el hallazgo: el defecto no está en la página."
                            : "El defecto que el probe mide quedó resuelto."
                          : probeRecheck.afterStatus === "absent"
                            ? "El probe ya no está en el flujo: el parche no prueba nada sobre él."
                            : "El probe sigue fallando: el parche no tocó el defecto que mide."}
                      </p>
                    </div>
                  )}
                  {(displayedFlow?.diagnostics.findingEvidence?.length ?? 0) > 0 && (
                    <p className="mt-2 text-[11px] text-slate-400">
                      La evidencia antes/después de cada hallazgo está en{" "}
                      <span className="font-medium text-slate-200">Mapeador → UI · PNG</span>.
                    </p>
                  )}
                </div>

                {displayedRepair.status !== "failed" && displayedRepair.patches.length > 0 && (
                  <button
                    onClick={() => handleRollback(displayedRepair.id)}
                    disabled={revertingId === displayedRepair.id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#2C3548] bg-[#161C28] px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-red-500/40 hover:text-red-200 disabled:opacity-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    {revertingId === displayedRepair.id ? "Revirtiendo..." : "Revertir parche"}
                  </button>
                )}
              </div>

              {/* Exact Token Accounting Strip */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                {[
                  { label: "Prompt", value: displayedRepair.promptTokens.toLocaleString("es-ES"), tone: "text-slate-100" },
                  { label: "Completion", value: displayedRepair.completionTokens.toLocaleString("es-ES"), tone: "text-slate-100" },
                  { label: "Total IA", value: displayedRepair.totalTokens.toLocaleString("es-ES"), tone: "text-indigo-300" },
                  { label: "Ahorro vs repo", value: `${displayedRepair.savingsPercent}%`, tone: "text-emerald-400" },
                  { label: "Re-verificación", value: "0 tok", tone: "text-emerald-300" },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-lg border border-[#1D2434] bg-[#0B0E15] px-3.5 py-2.5"
                  >
                    <div className="text-[11px] text-slate-500">{stat.label}</div>
                    <div className={`mt-0.5 font-mono text-base font-semibold tabular-nums ${stat.tone}`}>
                      {stat.value}
                    </div>
                  </div>
                ))}
              </div>

              {/* Tool-Calling Sequence */}
              <div>
                <h4 className="mb-2 text-xs font-medium text-slate-400">
                  Secuencia de Tool Calling ({displayedRepair.toolCalls.length} llamadas)
                </h4>
                <div className="space-y-1.5">
                  {displayedRepair.toolCalls.map((tc) => (
                    <div
                      key={tc.step}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#1B2231] bg-[#0A0D13] px-3.5 py-2 font-mono text-[11px]"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-slate-600">{tc.step}.</span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] ${
                            tc.tool === "run_deterministic_mapper" || tc.tool === "capture_after_png"
                              ? "bg-emerald-500/12 text-emerald-300"
                              : "bg-indigo-500/12 text-indigo-300"
                          }`}
                        >
                          {tc.tool}
                        </span>
                        <span className="text-slate-300 truncate">{tc.resultSummary}</span>
                      </div>
                      <span className="shrink-0 text-slate-500 tabular-nums">
                        {tc.tokens === 0 ? (
                          <span className="inline-flex items-center gap-1 text-emerald-400">
                            <ShieldCheck className="h-3 w-3" /> 0 tok
                          </span>
                        ) : (
                          `${tc.tokens} tok`
                        )}{" "}
                        · {tc.durationMs}ms
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Real Visual Proof: Before .png vs After .png (with Slider & Download) */}
              {displayedRepair.beforeSnapshotUrl && (
                <ScreenshotCompare
                  flowCode={displayedRepair.flowCode}
                  beforeUrl={displayedRepair.beforeSnapshotUrl}
                  afterUrl={
                    displayedRepair.status !== "failed"
                      ? displayedRepair.afterSnapshotUrl ?? null
                      : null
                  }
                  pixelDiffPercent={
                    displayedRepair.status !== "failed"
                      ? displayedRepair.pixelDiffPercent ?? null
                      : null
                  }
                  captionBefore="Estado capturado por Playwright al detectar el issue."
                  captionAfter="Estado verificado tras aplicar el parche y re-ejecutar Desktop + Mobile + @axe-core (0 tokens)."
                />
              )}

              {displayedFlow && (displayedFlow.diagnostics.findingEvidence?.length ?? 0) > 0 && (
                <FindingEvidenceGallery
                  flowId={displayedFlow.id}
                  steps={displayedFlow.steps}
                  items={displayedFlow.diagnostics.discovery?.items ?? []}
                  evidence={displayedFlow.diagnostics.findingEvidence ?? []}
                  title="Qué cambió este parche"
                />
              )}

              {/* Real Surgical Unified Diff Viewer */}
              {displayedRepair.patches.length > 0 && (
                <div className="space-y-3">
                  <h4 className="text-xs font-medium text-slate-400">
                    Comparativo quirúrgico (antes / después)
                  </h4>
                  {displayedRepair.patches.map((patch, idx) => (
                    <UnifiedDiffViewer
                      key={idx}
                      filePath={patch.filePath}
                      beforeContent={patch.beforeContent}
                      afterContent={patch.afterContent}
                      linesAdded={patch.linesAdded}
                      linesRemoved={patch.linesRemoved}
                      explanation={patch.explanation}
                      gate={patch.gate}
                      isolation={patch.isolation}
                      model={patch.model}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
