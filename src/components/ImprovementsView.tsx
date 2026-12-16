"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Code2,
  Lightbulb,
  Monitor,
  Palette,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  X,
} from "lucide-react";
import {
  GROQ_MODELS,
  type GroqModelId,
  type ImprovementSuggestionRecord,
  type ProjectRecord,
  type QaFlowRecord,
} from "@/components/types";

interface ImprovementsViewProps {
  project: ProjectRecord;
  flows: QaFlowRecord[];
  suggestions: ImprovementSuggestionRecord[];
  selectedModel: GroqModelId;
  onChangeModel: (m: GroqModelId) => void;
  onGenerate: (scope: "both" | "ui_ux" | "code") => Promise<void>;
  onAction: (id: number, action: "apply" | "dismiss" | "restore") => Promise<void>;
  onGoToRepair: () => void;
}

export function ImprovementsView({
  project,
  flows,
  suggestions,
  selectedModel,
  onChangeModel,
  onGenerate,
  onAction,
  onGoToRepair,
}: ImprovementsViewProps) {
  const [scope, setScope] = useState<"both" | "ui_ux" | "code">("both");
  const [filterCat, setFilterCat] = useState<"all" | "ui_ux" | "code">("all");
  const [filterStatus, setFilterStatus] = useState<"active" | "applied" | "all">("active");
  const [generating, setGenerating] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const isUrlMode = project.mode === "url";

  const failingCount = flows.filter((f) => f.status === "FALLIDO").length;
  const warningCount = flows.filter((f) => f.status === "ADVERTENCIA").length;
  const isPostGreen = failingCount === 0 && warningCount === 0;
  const totalAxe = flows.reduce(
    (sum, f) => sum + (f.diagnostics?.axeViolations?.length ?? 0),
    0
  );

  const pendingCount = suggestions.filter((s) => s.status === "pending").length;
  const appliedCount = suggestions.filter((s) => s.status === "applied").length;
  const totalTokens = suggestions.reduce((sum, s) => sum + s.tokensUsed, 0);

  const visible = suggestions.filter((s) => {
    if (filterCat !== "all" && s.category !== filterCat) return false;
    if (filterStatus === "active" && s.status !== "pending") return false;
    if (filterStatus === "applied" && s.status !== "applied") return false;
    return true;
  });

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      await onGenerate(scope);
      setFilterStatus("all");
    } finally {
      setGenerating(false);
    }
  };

  const handleCardAction = async (id: number, action: "apply" | "dismiss" | "restore") => {
    setBusyId(id);
    try {
      await onAction(id, action);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Explicit Timing Gate Policy Banner ("¿Cuándo debe actuar Capa 3B?") */}
      <div
        className={`rounded-xl border px-5 py-4 ${
          isPostGreen
            ? "border-emerald-500/30 bg-emerald-500/[0.06]"
            : "border-amber-500/25 bg-amber-500/[0.05]"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3 max-w-3xl">
            {isPostGreen ? (
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
            ) : (
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
            )}
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-slate-100">
                  {isUrlMode
                    ? "Diagnóstico de URL externa · Solo diagnóstico"
                    : isPostGreen
                      ? "Momento óptimo: proyecto en verde (Fase Post-Verde)"
                      : `Momento sugerido: esperar a Post-Verde (${failingCount} fallos · ${warningCount} alertas activos)`}
                </h2>
                <span className="rounded bg-white/5 px-2 py-0.5 font-mono text-[10px] text-slate-400">
                  {isUrlMode ? "Recomendaciones sin parche" : "Capa 3B · Opt-in"}
                </span>
              </div>
              <p className="text-xs leading-relaxed text-slate-300">
                {isUrlMode
                  ? "Las recomendaciones se generan desde hallazgos medidos en el sitio (axe por regla y selector, geometría móvil, overflow, consola/red y capturas). No se modifica el sitio ni se aplican parches."
                  : isPostGreen
                    ? "Todos los flujos Desktop y Mobile están en OK. Ahora sí conviene activar el Asesor IA para proponer mejoras de código y UI/UX sin mezclar refactors con corrección de bugs."
                    : "Para no mezclar bugfixes con refactors ni gastar tokens dobles, la regla óptima es reparar primero en Capa 3A y correr Mejoras IA al estar en verde (antes de un release o PR). Igual puedes ejecutarlo bajo demanda ahora."}
              </p>
            </div>
          </div>

          {!isPostGreen && !isUrlMode && (
            <button
              onClick={onGoToRepair}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20"
            >
              Ir a Capa 3A (Reparar)
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Control Bar: Scope (Code + UI/UX) + Compact Prompt Trigger */}
      <div className="rounded-xl border border-[#1F2533] bg-[#11151D] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              {isUrlMode ? "Asesor de Mejoras (sitio externo)" : "Asesor de Mejoras (Código + UI/UX)"}
            </h3>
            <p className="mt-0.5 text-xs text-slate-400">
              {isUrlMode
                ? `Recibe el diagnóstico medido de ${project.name}: @axe-core/playwright (${totalAxe} señales), geometría móvil 375×812, overflow, consola/red y capturas. Devuelve recomendaciones accionables sin archivos fuente.`
                : `Recibe únicamente el resumen compacto de @axe-core/playwright (${totalAxe} señales), métricas Mobile 375×812 y fragmentos clave de ${project.name} — nunca todo el repo.`}
            </p>
          </div>
          <div className="font-mono text-xs text-slate-400 tabular-nums">
            Consumido 3B: <span className="text-indigo-300 font-medium">{totalTokens.toLocaleString("es-ES")} tok</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1C2230] pt-4">
          <div className="flex flex-wrap items-center gap-2">
            {/* Scope buttons */}
            <div className="inline-flex rounded-lg border border-[#242D40] bg-[#0B0E15] p-0.5 text-xs">
              {(
                [
                  { id: "both", label: "Código + UI/UX" },
                  { id: "ui_ux", label: "Solo UI/UX" },
                  { id: "code", label: "Solo Código" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setScope(item.id)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                    scope === item.id
                      ? "bg-indigo-500/20 text-indigo-200"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <select
              value={selectedModel}
              onChange={(e) => onChangeModel(e.target.value as GroqModelId)}
              aria-label="Modelo Groq para sugerencias"
              className="rounded-lg border border-[#242D40] bg-[#0B0E15] px-2.5 py-1.5 font-mono text-xs text-slate-200 outline-none focus:border-indigo-400"
            >
              {GROQ_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={handleGenerate}
            disabled={generating}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-500 px-4 py-2 text-xs font-medium text-white transition hover:bg-indigo-400 disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {generating ? "Analizando con Groq..." : "Analizar mejoras (Groq)"}
          </button>
        </div>
      </div>

      {/* Filter Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 text-xs">
          {(
            [
              { id: "all", label: `Todas (${suggestions.length})` },
              {
                id: "ui_ux",
                label: `UI/UX (${suggestions.filter((s) => s.category === "ui_ux").length})`,
              },
              {
                id: "code",
                label: `Código (${suggestions.filter((s) => s.category === "code").length})`,
              },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              onClick={() => setFilterCat(f.id)}
              className={`rounded-lg px-3 py-1.5 font-medium transition ${
                filterCat === f.id
                  ? "bg-[#1A2232] text-slate-100"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 text-[11px] font-mono">
          {(isUrlMode
            ? [
                { id: "active" as const, label: `Pendientes (${pendingCount})` },
                { id: "all" as const, label: "Historial" },
              ]
            : [
                { id: "active" as const, label: `Pendientes (${pendingCount})` },
                { id: "applied" as const, label: `Aplicadas (${appliedCount})` },
                { id: "all" as const, label: "Historial" },
              ]
          ).map((st) => (
            <button
              key={st.id}
              onClick={() => setFilterStatus(st.id)}
              className={`rounded-md px-2.5 py-1 transition ${
                filterStatus === st.id
                  ? "bg-[#1A2232] text-slate-100"
                  : "text-slate-500 hover:text-slate-300"
              }`}
            >
              {st.label}
            </button>
          ))}
        </div>
      </div>

      {/* Suggestion Cards */}
      {visible.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#242D40] bg-[#10141C] px-6 py-12 text-center">
          <Lightbulb className="mx-auto mb-2.5 h-7 w-7 text-indigo-400/80" />
          <p className="text-sm font-medium text-slate-200">
            {suggestions.length === 0
              ? `Aún no has pedido sugerencias para ${project.name}`
              : "No hay sugerencias en este filtro"}
          </p>
          <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
            Pulsa <span className="text-indigo-300">Analizar mejoras (Groq)</span> cuando quieras que la IA proponga optimizaciones concretas de código, accesibilidad axe-core y UX móvil.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {visible.map((sug) => {
            const isUi = sug.category === "ui_ux";
            const impactColor =
              sug.impact === "alto"
                ? "text-emerald-300 bg-emerald-500/12 border-emerald-500/25"
                : sug.impact === "medio"
                  ? "text-amber-300 bg-amber-500/12 border-amber-500/25"
                  : "text-slate-300 bg-slate-500/12 border-slate-500/25";

            return (
              <article
                key={sug.id}
                className="flex flex-col justify-between rounded-xl border border-[#1F2636] bg-[#11151D] p-5 space-y-4"
              >
                <div className="space-y-3">
                  {/* Card Meta */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[10px] font-medium ${
                          isUi
                            ? "bg-indigo-500/15 text-indigo-300"
                            : "bg-sky-500/15 text-sky-300"
                        }`}
                      >
                        {isUi ? <Palette className="h-3 w-3" /> : <Code2 className="h-3 w-3" />}
                        {isUi ? "UI / UX" : "Código"}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">{sug.code}</span>
                      <span className="inline-flex items-center gap-1 font-mono text-[10px] text-slate-500">
                        {sug.viewport === "mobile" ? (
                          <>
                            <Smartphone className="h-3 w-3" /> Mobile
                          </>
                        ) : sug.viewport === "desktop" ? (
                          <>
                            <Monitor className="h-3 w-3" /> Desktop
                          </>
                        ) : (
                          "Desktop + Mobile"
                        )}
                      </span>
                    </div>
                    <span
                      className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${impactColor}`}
                    >
                      impacto {sug.impact}
                    </span>
                  </div>

                  {/* Title + Rationale */}
                  <div>
                    <h4 className="text-sm font-semibold text-slate-100 leading-snug">
                      {sug.title}
                    </h4>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                      {sug.rationale}
                    </p>
                  </div>

                  {/* File + Origin */}
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-slate-500">
                    <span className="truncate">{sug.filePath || sug.route}</span>
                    <span className="text-emerald-300/80">{sug.sourceSignal}</span>
                  </div>

                  {/* Compact Proposed Snippet Diff */}
                  {sug.afterSnippet && (
                    <div className="overflow-hidden rounded-lg border border-[#1B2231] bg-[#080A0E] font-mono text-[11px] leading-relaxed">
                      {sug.beforeSnippet && (
                        <pre className="overflow-x-auto bg-red-500/[0.08] px-3 py-1.5 text-red-200/85 border-b border-[#1A202D]">
                          - {sug.beforeSnippet}
                        </pre>
                      )}
                      <pre className="overflow-x-auto bg-emerald-500/[0.09] px-3 py-2 text-emerald-200">
                        + {sug.afterSnippet}
                      </pre>
                    </div>
                  )}
                </div>

                {/* Footer actions */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1B2231] pt-3">
                  <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                    {sug.tokensUsed} tok · esfuerzo {sug.effort}
                  </span>

                  {sug.status === "pending" ? (
                    <div className="flex items-center gap-2">
                      {isUrlMode && (
                        <span className="rounded-full border border-emerald-500/25 bg-emerald-500/[0.06] px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                          Solo recomendación
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={busyId === sug.id}
                        onClick={() => handleCardAction(sug.id, "dismiss")}
                        className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs text-slate-400 transition hover:bg-white/5 hover:text-slate-200 disabled:opacity-40"
                      >
                        <X className="h-3.5 w-3.5" />
                        Descartar
                      </button>
                      {!isUrlMode && (
                        <button
                          type="button"
                          disabled={busyId === sug.id}
                          onClick={() => handleCardAction(sug.id, "apply")}
                          className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-3 py-1 text-xs font-medium text-[#05140D] transition hover:bg-emerald-400 disabled:opacity-40"
                        >
                          <Check className="h-3.5 w-3.5" />
                          {busyId === sug.id ? "Aplicando..." : "Aplicar mejora"}
                        </button>
                      )}
                    </div>
                  ) : isUrlMode ? (
                    <span className="rounded-full bg-slate-500/15 px-2 py-0.5 font-mono text-[10px] text-slate-400">
                      Descartada
                    </span>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-[10px] ${
                          sug.status === "applied"
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-slate-500/15 text-slate-400"
                        }`}
                      >
                        {sug.status === "applied" ? "Aplicada al archivo" : "Descartada"}
                      </span>
                      <button
                        type="button"
                        disabled={busyId === sug.id}
                        onClick={() => handleCardAction(sug.id, "restore")}
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-400 hover:text-slate-100"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Revertir
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
