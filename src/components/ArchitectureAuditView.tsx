"use client";

import React, { useState } from "react";
import {
  Check,
  Clock,
  Copy,
  FolderTree,
  Layers,
  ListChecks,
  Package,
  Plus,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import type { AuditPayload, AuditTaskRecord } from "@/components/types";

interface ArchitectureAuditViewProps {
  audit: AuditPayload | null;
  onToggleTask: (task: AuditTaskRecord) => Promise<void>;
  onUpdateNote: (taskId: number, notes: string) => Promise<void>;
  onAddTask: (payload: {
    phase: number;
    layer: "capa-1" | "capa-2" | "capa-3" | "contrato" | "infra";
    title: string;
    description: string;
    modulePath: string;
    priority: "critica" | "alta" | "media";
    effort: string;
  }) => Promise<void>;
}

const SEVERITY_STYLE = {
  fortaleza: {
    badge: "border-emerald-500/30 bg-emerald-500/12 text-emerald-300",
    label: "Fortaleza",
  },
  critica: {
    badge: "border-red-500/30 bg-red-500/12 text-red-300",
    label: "Crítica",
  },
  alta: {
    badge: "border-amber-500/30 bg-amber-500/12 text-amber-300",
    label: "Alta",
  },
  media: {
    badge: "border-indigo-500/30 bg-indigo-500/12 text-indigo-300",
    label: "Media",
  },
} as const;

const LAYER_LABELS: Record<string, string> = {
  contrato: "Contrato",
  "capa-1": "Capa 1 · 0 tok",
  "capa-2": "Capa 2 · UI",
  "capa-3": "Capa 3 · Groq",
  infra: "Infra / Sandbox",
};

export function ArchitectureAuditView({
  audit,
  onToggleTask,
  onUpdateNote,
  onAddTask,
}: ArchitectureAuditViewProps) {
  const [section, setSection] = useState<"audit" | "libs" | "modules" | "plan">("audit");
  const [selectedModId, setSelectedModId] = useState("ui-auditor");
  const [copiedPkg, setCopiedPkg] = useState<string | null>(null);
  const [phaseFilter, setPhaseFilter] = useState<number | "ALL">("ALL");
  const [editingNoteId, setEditingNoteId] = useState<number | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [showAddModal, setShowAddModal] = useState(false);

  // Add milestone state
  const [newPhase, setNewPhase] = useState(4);
  const [newLayer, setNewLayer] = useState<"capa-1" | "capa-2" | "capa-3" | "contrato" | "infra">("capa-3");
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newModule, setNewModule] = useState("packages/repair-agent/");
  const [newPriority, setNewPriority] = useState<"critica" | "alta" | "media">("alta");
  const [newEffort, setNewEffort] = useState("2 días");
  const [submitting, setSubmitting] = useState(false);

  if (!audit) {
    return (
      <div className="rounded-xl border border-[#1F2533] bg-[#11151D] p-12 text-center text-sm text-slate-400">
        Cargando auditoría y plan de implementación...
      </div>
    );
  }

  const completedCount = audit.tasks.filter((t) => t.completed).length;
  const totalTasks = audit.tasks.length;
  const pct = totalTasks > 0 ? Math.round((completedCount / totalTasks) * 100) : 0;

  const selectedMod =
    audit.modules.find((m) => m.id === selectedModId) ?? audit.modules[0];

  const visibleTasks =
    phaseFilter === "ALL"
      ? audit.tasks
      : audit.tasks.filter((t) => t.phase === phaseFilter);

  const groupedPhases = Array.from(new Set(visibleTasks.map((t) => t.phase))).sort((a, b) => a - b);

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newDesc.trim()) return;
    setSubmitting(true);
    try {
      await onAddTask({
        phase: newPhase,
        layer: newLayer,
        title: newTitle.trim(),
        description: newDesc.trim(),
        modulePath: newModule.trim() || "packages/core-contract/",
        priority: newPriority,
        effort: newEffort.trim() || "2 días",
      });
      setShowAddModal(false);
      setNewTitle("");
      setNewDesc("");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Crisp Verdict Overview Card */}
      <div className="rounded-xl border border-[#1F2533] bg-[#11151D] p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                {audit.summary.score}
              </span>
              <span className="text-xs font-medium text-slate-400">
                Auditoría técnica · Arquitectura de 3 capas desacopladas
              </span>
            </div>
            <h2 className="text-xl font-semibold tracking-tight text-slate-50">
              {audit.summary.verdict}
            </h2>
            <p className="text-[13px] leading-relaxed text-slate-300">
              {audit.summary.headline}
            </p>
          </div>
        </div>

        {/* Visual Evolved Pipeline: Capa 1 -> Capa 2 -> Capa 3A -> Capa 3B */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4 items-stretch pt-1">
          <div className="rounded-lg border border-emerald-500/25 bg-[#0C1514] p-3.5">
            <div className="flex items-center justify-between font-mono text-[10px]">
              <span className="text-emerald-300 uppercase">Capa 1</span>
              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300">0 TOK</span>
            </div>
            <div className="mt-1.5 text-xs font-medium text-slate-100">
              Playwright + @axe-core + Mobile
            </div>
            <div className="mt-1 font-mono text-[10px] text-slate-400">
              Desktop + 375px + antes.png + AST
            </div>
          </div>

          <div className="rounded-lg border border-[#263044] bg-[#0D111A] p-3.5">
            <div className="flex items-center justify-between font-mono text-[10px]">
              <span className="text-slate-300 uppercase">Capa 2</span>
              <span className="rounded bg-white/5 px-1.5 py-0.5 text-slate-300">0 TOK</span>
            </div>
            <div className="mt-1.5 text-xs font-medium text-slate-100">
              Control Human-in-the-Loop
            </div>
            <div className="mt-1 font-mono text-[10px] text-slate-400">
              Edita flujos · aprueba PNG diff
            </div>
          </div>

          <div className="rounded-lg border border-indigo-500/25 bg-[#101224] p-3.5">
            <div className="flex items-center justify-between font-mono text-[10px]">
              <span className="text-indigo-300 uppercase">Capa 3A · Bugs</span>
              <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-indigo-300">SI FALLA</span>
            </div>
            <div className="mt-1.5 text-xs font-medium text-slate-100">
              Reparador Groq + Worktree
            </div>
            <div className="mt-1 font-mono text-[10px] text-slate-400">
              Parche mínimo → despues.png
            </div>
          </div>

          <div className="rounded-lg border border-sky-500/25 bg-[#0D1420] p-3.5">
            <div className="flex items-center justify-between font-mono text-[10px]">
              <span className="text-sky-300 uppercase">Capa 3B · Mejoras</span>
              <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-sky-300">POST-VERDE</span>
            </div>
            <div className="mt-1.5 text-xs font-medium text-slate-100">
              Asesor Código + UI/UX (Opt-in)
            </div>
            <div className="mt-1 font-mono text-[10px] text-slate-400">
              Solo cuando todo está OK
            </div>
          </div>
        </div>

        {/* Benchmarks */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 border-t border-[#1C2230] pt-4">
          {audit.summary.benchmarks.map((b) => (
            <div key={b.label}>
              <div className="text-[11px] text-slate-500">{b.label}</div>
              <div className="mt-0.5 font-mono text-base font-semibold text-slate-100 tabular-nums">
                {b.value}
              </div>
              <div className="text-[11px] text-slate-500">{b.note}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Focused Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-[#1F2533] bg-[#11151D] p-1">
          <button
            onClick={() => setSection("audit")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              section === "audit" ? "bg-[#1D2535] text-slate-100" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            Auditoría ({audit.findings.length})
          </button>
          <button
            onClick={() => setSection("libs")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              section === "libs" ? "bg-[#1D2535] text-slate-100" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Package className="h-3.5 w-3.5" />
            Librerías UI/UX y Timing
          </button>
          <button
            onClick={() => setSection("modules")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              section === "modules" ? "bg-[#1D2535] text-slate-100" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <FolderTree className="h-3.5 w-3.5" />
            Módulos ({audit.modules.length})
          </button>
          <button
            onClick={() => setSection("plan")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              section === "plan" ? "bg-[#1D2535] text-slate-100" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <ListChecks className="h-3.5 w-3.5" />
            Plan de implementación ({completedCount}/{totalTasks})
          </button>
        </div>

        {section === "plan" && (
          <button
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#283246] bg-[#151A25] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-emerald-500/40 hover:text-emerald-200"
          >
            <Plus className="h-3.5 w-3.5" />
            Añadir hito
          </button>
        )}
      </div>

      {/* Section 1: Findings */}
      {section === "audit" && (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {audit.findings.map((f) => {
            const sev = SEVERITY_STYLE[f.severity];
            return (
              <article
                key={f.id}
                className="rounded-xl border border-[#1F2533] bg-[#11151D] p-5 flex flex-col justify-between space-y-3"
              >
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-slate-500">
                      {f.id} · {f.layer}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${sev.badge}`}
                    >
                      {sev.label}
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold text-slate-100 leading-snug">
                    {f.title}
                  </h3>
                  <p className="text-xs leading-relaxed text-slate-400">{f.diagnosis}</p>
                  <div className="rounded-lg border border-[#1B2231] bg-[#0B0E15] p-3 text-xs leading-relaxed text-slate-200">
                    <span className="font-medium text-emerald-300">Recomendación: </span>
                    {f.solution}
                  </div>
                </div>
                <div className="pt-1 font-mono text-[11px] text-indigo-300/90">
                  Impacto: {f.tokenImpact}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Section 1B: UI/UX 0-Token Libraries (@axe-core/playwright + Companions) & Layer 3B Timing */}
      {section === "libs" && (
        <div className="space-y-5">
          {/* Timing Decision Table: When should AI Improvements run? */}
          <div className="rounded-xl border border-[#1F2533] bg-[#11151D] overflow-hidden">
            <div className="border-b border-[#1E2432] px-5 py-3.5 flex items-center gap-2">
              <Clock className="h-4 w-4 text-sky-400" />
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  ¿En qué momento exacto interviene la IA para sugerir mejoras (Código + UI/UX)?
                </h3>
                <p className="text-xs text-slate-400">
                  Regla de oro: nunca durante el mapeo ni mezclada con reparación de bugs — solo como fase opcional Post-Verde bajo demanda humana.
                </p>
              </div>
            </div>
            <div className="divide-y divide-[#181E2B]">
              {audit.timingGuide.map((row) => (
                <div
                  key={row.stage}
                  className="grid grid-cols-1 gap-3 px-5 py-4 md:grid-cols-12 items-start text-xs"
                >
                  <div className="md:col-span-3 flex items-center gap-2.5">
                    <span
                      className={`inline-flex h-6 min-w-7 items-center justify-center rounded-md px-1.5 font-mono text-[11px] font-semibold ${
                        row.stage === "3B"
                          ? "bg-sky-500/15 text-sky-300"
                          : row.runAi
                            ? "bg-indigo-500/15 text-indigo-300"
                            : "bg-emerald-500/15 text-emerald-300"
                      }`}
                    >
                      {row.stage}
                    </span>
                    <div>
                      <div className="font-medium text-slate-100">{row.label}</div>
                      <div className="font-mono text-[10px] text-slate-500">
                        {row.runAi ? "Consume IA (acotado)" : "0 tokens IA"}
                      </div>
                    </div>
                  </div>
                  <div className="md:col-span-3 text-slate-300">
                    <span className="block text-[10px] font-mono uppercase text-slate-500 mb-0.5">Cuándo</span>
                    {row.when}
                  </div>
                  <div className="md:col-span-6 space-y-1">
                    <p className="text-slate-300 leading-relaxed">{row.goal}</p>
                    <p className="font-mono text-[10.5px] text-slate-500">
                      Entrada: {row.payload} · <span className="text-slate-400">{row.recommendedModel}</span>
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* UI/UX Deterministic Library Stack (0 tokens) */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-100">
                Stack UI/UX y Mobile determinista (0 tokens)
              </h3>
              <span className="font-mono text-[11px] text-emerald-400">
                Desktop 1280×720 + Mobile 375×812 (hasTouch)
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
              {audit.uiLibraries.map((lib) => (
                <article
                  key={lib.pkg}
                  className="rounded-xl border border-[#1F2533] bg-[#11151D] p-5 flex flex-col justify-between space-y-3"
                >
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <code className="font-mono text-xs font-semibold text-emerald-300">
                        {lib.pkg}
                      </code>
                      <span
                        className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                          lib.status === "validada"
                            ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-300"
                            : "border-sky-500/30 bg-sky-500/10 text-sky-300"
                        }`}
                      >
                        {lib.status === "validada" ? "En tu stack · 0 tok" : "Complemento · 0 tok"}
                      </span>
                    </div>
                    <p className="text-xs font-medium text-slate-200">{lib.role}</p>
                    <ul className="space-y-1 text-xs text-slate-400">
                      {lib.detects.map((d) => (
                        <li key={d} className="flex gap-1.5">
                          <span className="text-emerald-400">·</span>
                          <span>{d}</span>
                        </li>
                      ))}
                    </ul>
                    <p className="text-[11px] text-slate-300 leading-relaxed pt-0.5">
                      {lib.whyItFits}
                    </p>
                  </div>

                  <div className="relative rounded-lg border border-[#1B2231] bg-[#080A0E] p-3">
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(lib.snippet);
                        setCopiedPkg(lib.pkg);
                        setTimeout(() => setCopiedPkg(null), 1600);
                      }}
                      className="absolute right-2 top-2 rounded p-1 text-slate-500 hover:bg-white/5 hover:text-slate-200"
                      aria-label={`Copiar ejemplo de ${lib.pkg}`}
                    >
                      {copiedPkg === lib.pkg ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <pre className="overflow-x-auto pr-7 font-mono text-[10.5px] leading-relaxed text-slate-300">
                      {lib.snippet}
                    </pre>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Section 2: Scalable Monorepo Module Structure */}
      {section === "modules" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-5 rounded-xl border border-[#1F2533] bg-[#11151D] overflow-hidden">
            <div className="border-b border-[#1E2432] px-4 py-3 font-mono text-xs text-slate-400">
              tramaqa-monorepo/
            </div>
            <div className="divide-y divide-[#181E2B]">
              {audit.modules.map((mod) => {
                const active = selectedMod.id === mod.id;
                return (
                  <button
                    key={mod.id}
                    onClick={() => setSelectedModId(mod.id)}
                    className={`w-full text-left px-4 py-3.5 transition border-l-2 ${
                      active
                        ? "border-l-emerald-400 bg-[#171E2C]"
                        : "border-l-transparent hover:bg-white/[0.025]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-medium text-slate-100">
                        {mod.path}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                          mod.tokenPolicy === "0 tokens"
                            ? "bg-emerald-500/12 text-emerald-300"
                            : "bg-indigo-500/12 text-indigo-300"
                        }`}
                      >
                        {mod.tokenPolicy}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-400">{mod.name}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-7 rounded-xl border border-[#1F2533] bg-[#11151D] p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#1C2230] pb-4">
              <div>
                <div className="flex items-center gap-2 font-mono text-xs text-emerald-300">
                  <Layers className="h-3.5 w-3.5" />
                  {selectedMod.path}
                </div>
                <h3 className="mt-1 text-lg font-semibold text-slate-50">{selectedMod.name}</h3>
              </div>
              <span
                className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] ${
                  selectedMod.tokenPolicy === "0 tokens"
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    : "border-indigo-500/30 bg-indigo-500/10 text-indigo-300"
                }`}
              >
                {selectedMod.tokenPolicy}
              </span>
            </div>

            <p className="text-[13px] leading-relaxed text-slate-300">{selectedMod.role}</p>

            <div>
              <div className="mb-2 text-xs font-medium text-slate-400">Archivos internos sugeridos</div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 rounded-lg border border-[#1B2231] bg-[#080A0E] p-3.5 font-mono text-[11px] text-slate-300">
                {selectedMod.files.map((file) => (
                  <div key={file} className="truncate">
                    <span className="text-slate-600">├─ </span>
                    {file}
                  </div>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-2 text-xs font-medium text-slate-400">Contrato de interfaz</div>
              <pre className="overflow-x-auto rounded-lg border border-[#1B2231] bg-[#080A0E] px-3.5 py-2.5 font-mono text-[11px] text-emerald-300">
                {selectedMod.keyInterface}
              </pre>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {selectedMod.stack.map((tool) => (
                <span
                  key={tool}
                  className="rounded-md border border-[#242D40] bg-[#161C28] px-2.5 py-1 font-mono text-[11px] text-slate-300"
                >
                  {tool}
                </span>
              ))}
            </div>

            <div className="rounded-lg border border-[#1F2739] bg-[#0D1119] px-4 py-3 text-xs text-slate-300">
              <span className="font-medium text-slate-100">Escalado multi-archivo: </span>
              {selectedMod.scalingNote}
            </div>
          </div>
        </div>
      )}

      {/* Section 3: Persisted Phased Implementation Roadmap */}
      {section === "plan" && (
        <div className="space-y-4">
          {/* Progress header + phase filter */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#1F2533] bg-[#11151D] px-5 py-4">
            <div className="flex items-center gap-4 min-w-[220px] flex-1 max-w-md">
              <div className="flex-1">
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="text-slate-300 font-medium">Avance del roadmap</span>
                  <span className="font-mono text-emerald-300 tabular-nums">
                    {completedCount}/{totalTasks} ({pct}%)
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-[#1C2332]">
                  <div
                    className="h-full rounded-full bg-emerald-400 transition-all duration-300"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1 text-[11px]">
              {(["ALL", 1, 2, 3, 4, 5] as const).map((p) => (
                <button
                  key={String(p)}
                  onClick={() => setPhaseFilter(p)}
                  className={`rounded-md px-2.5 py-1 font-mono transition ${
                    phaseFilter === p
                      ? "bg-[#1F2739] text-slate-100"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {p === "ALL" ? "Todas" : `F${p}`}
                </button>
              ))}
            </div>
          </div>

          {groupedPhases.map((phaseNum) => {
            const phaseTasks = visibleTasks.filter((t) => t.phase === phaseNum);
            return (
              <div
                key={phaseNum}
                className="rounded-xl border border-[#1F2533] bg-[#11151D] overflow-hidden"
              >
                <div className="border-b border-[#1C2230] bg-[#0F131B] px-5 py-3 flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-200">
                    {phaseTasks[0]?.phaseTitle}
                  </h3>
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {phaseTasks.filter((t) => t.completed).length}/{phaseTasks.length} completados
                  </span>
                </div>
                <div className="divide-y divide-[#181E2B]">
                  {phaseTasks.map((task) => {
                    const editingThis = editingNoteId === task.id;
                    return (
                      <div key={task.id} className="px-5 py-4 space-y-2">
                        <div className="flex items-start gap-3">
                          <button
                            type="button"
                            onClick={() => onToggleTask(task)}
                            aria-label={`Marcar ${task.title}`}
                            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border transition ${
                              task.completed
                                ? "border-emerald-500 bg-emerald-500 text-[#05140D]"
                                : "border-[#323D54] bg-[#0B0E15] hover:border-emerald-400"
                            }`}
                          >
                            {task.completed && <Check className="h-3.5 w-3.5 stroke-[2.75]" />}
                          </button>
                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span
                                className={`text-[13px] font-medium ${
                                  task.completed ? "text-slate-400 line-through" : "text-slate-100"
                                }`}
                              >
                                {task.title}
                              </span>
                              <div className="flex items-center gap-2 font-mono text-[10px]">
                                <span className="rounded bg-[#182030] px-2 py-0.5 text-slate-300">
                                  {LAYER_LABELS[task.layer] ?? task.layer}
                                </span>
                                <span className="text-slate-500">{task.effort}</span>
                              </div>
                            </div>
                            <p className="mt-1 text-xs leading-relaxed text-slate-400">
                              {task.description}
                            </p>
                            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                              <code className="font-mono text-[11px] text-slate-500">
                                {task.modulePath}
                              </code>
                              <button
                                onClick={() => {
                                  if (editingThis) {
                                    setEditingNoteId(null);
                                  } else {
                                    setEditingNoteId(task.id);
                                    setNoteDraft(task.notes || "");
                                  }
                                }}
                                className="text-[11px] text-slate-500 hover:text-slate-200"
                              >
                                {task.notes ? "Editar nota" : "+ Nota"}
                              </button>
                            </div>
                            {!editingThis && task.notes && (
                              <p className="mt-1.5 rounded bg-[#0B0E15] px-3 py-1.5 text-[11px] text-emerald-300/85">
                                {task.notes}
                              </p>
                            )}
                            {editingThis && (
                              <div className="mt-2 flex gap-2">
                                <input
                                  value={noteDraft}
                                  onChange={(e) => setNoteDraft(e.target.value)}
                                  placeholder="Anota decisiones o bloqueos..."
                                  className="flex-1 rounded border border-[#283248] bg-[#0B0E15] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-emerald-500/60"
                                />
                                <button
                                  onClick={async () => {
                                    await onUpdateNote(task.id, noteDraft);
                                    setEditingNoteId(null);
                                  }}
                                  className="rounded bg-emerald-500 px-3 py-1.5 text-xs font-medium text-[#06140E] hover:bg-emerald-400"
                                >
                                  Guardar
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add Milestone Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-xl border border-[#263044] bg-[#121620] p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-100">Nuevo hito de implementación</h3>
              <button onClick={() => setShowAddModal(false)} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreateTask} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="mb-1 block text-slate-400">Fase</label>
                  <select
                    value={newPhase}
                    onChange={(e) => setNewPhase(Number(e.target.value))}
                    className="w-full rounded-lg border border-[#263044] bg-[#0B0E15] px-2.5 py-2 text-slate-100"
                  >
                    <option value={1}>Fase 1</option>
                    <option value={2}>Fase 2</option>
                    <option value={3}>Fase 3</option>
                    <option value={4}>Fase 4</option>
                    <option value={5}>Fase 5</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-slate-400">Capa</label>
                  <select
                    value={newLayer}
                    onChange={(e) => setNewLayer(e.target.value as typeof newLayer)}
                    className="w-full rounded-lg border border-[#263044] bg-[#0B0E15] px-2.5 py-2 text-slate-100"
                  >
                    <option value="capa-1">Capa 1 (0 tok)</option>
                    <option value="capa-2">Capa 2 (UI)</option>
                    <option value="capa-3">Capa 3 (Groq)</option>
                    <option value="contrato">Contrato</option>
                    <option value="infra">Infra</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-slate-400">Esfuerzo</label>
                  <input
                    value={newEffort}
                    onChange={(e) => setNewEffort(e.target.value)}
                    className="w-full rounded-lg border border-[#263044] bg-[#0B0E15] px-2.5 py-2 text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Título del hito</label>
                <input
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Ej: Añadir cache de embeddings locales / ripgrep MCP"
                  className="w-full rounded-lg border border-[#263044] bg-[#0B0E15] px-3 py-2 text-slate-100 outline-none focus:border-emerald-500/60"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Descripción técnica</label>
                <textarea
                  required
                  rows={2}
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  className="w-full rounded-lg border border-[#263044] bg-[#0B0E15] px-3 py-2 text-slate-100 outline-none focus:border-emerald-500/60"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-slate-400">Ruta del módulo</label>
                  <input
                    value={newModule}
                    onChange={(e) => setNewModule(e.target.value)}
                    className="w-full rounded-lg border border-[#263044] bg-[#0B0E15] px-3 py-2 font-mono text-slate-200"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-slate-400">Prioridad</label>
                  <select
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value as typeof newPriority)}
                    className="w-full rounded-lg border border-[#263044] bg-[#0B0E15] px-3 py-2 text-slate-100"
                  >
                    <option value="critica">Crítica</option>
                    <option value="alta">Alta</option>
                    <option value="media">Media</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="rounded-lg px-3 py-2 text-slate-400 hover:text-white"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-emerald-500 px-4 py-2 font-medium text-[#06140E] hover:bg-emerald-400 disabled:opacity-50"
                >
                  {submitting ? "Guardando..." : "Guardar hito"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
