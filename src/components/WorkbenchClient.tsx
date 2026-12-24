"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  ChevronDown,
  FileJson,
  FolderPlus,
  GitBranch,
  Lightbulb,
  Play,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Workflow,
} from "lucide-react";
import { ArchitectureAuditView } from "@/components/ArchitectureAuditView";
import { ContractExplorerView } from "@/components/ContractExplorerView";
import { EditUrlsModal } from "@/components/EditUrlsModal";
import { ImprovementsView } from "@/components/ImprovementsView";
import { MapperControlView } from "@/components/MapperControlView";
import { ProjectModal } from "@/components/ProjectModal";
import { RepairAgentView } from "@/components/RepairAgentView";
import { SecurityView } from "@/components/SecurityView";
import { TramaLogo } from "@/components/StatusPill";
import type {
  ActiveTab,
  AuditPayload,
  AuditTaskRecord,
  FlowStep,
  GroqModelId,
  ProjectDetailPayload,
  ProjectSummary,
  RepairRunRecord,
} from "@/components/types";

interface WorkbenchClientProps {
  initialProjects: ProjectSummary[];
  initialDetail: ProjectDetailPayload;
  initialAudit: AuditPayload;
}

export function WorkbenchClient({
  initialProjects,
  initialDetail,
  initialAudit,
}: WorkbenchClientProps) {
  const [projectsList, setProjectsList] = useState<ProjectSummary[]>(initialProjects);
  const [detail, setDetail] = useState<ProjectDetailPayload>(initialDetail);
  const [audit, setAudit] = useState<AuditPayload>(initialAudit);

  const [activeTab, setActiveTab] = useState<ActiveTab>("mapper");
  const [selectedFlowId, setSelectedFlowId] = useState<number | null>(
    () =>
      initialDetail.flows.find((f) => f.status === "FALLIDO")?.id ??
      initialDetail.flows[0]?.id ??
      null
  );
  const [repairFlowId, setRepairFlowId] = useState<number | null>(
    () => initialDetail.flows.find((f) => f.status !== "OK")?.id ?? null
  );

  const [isMapping, setIsMapping] = useState(false);
  const [mapLogs, setMapLogs] = useState<string[] | null>(null);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [showNewProject, setShowNewProject] = useState(false);
  const [showEditUrls, setShowEditUrls] = useState(false);
  const [customGroqKey, setCustomGroqKey] = useState("");
  const [selectedModel, setSelectedModel] = useState<GroqModelId>("auto");
  const [securityPending, setSecurityPending] = useState(0);
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "ai" | "err" } | null>(null);

  const notify = useCallback((text: string, tone: "ok" | "ai" | "err" = "ok") => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    // An error that vanishes in four seconds cannot be read, and the user has no
    // way to get it back: failures stay long enough to copy.
    const t = setTimeout(() => setToast(null), toast.tone === "err" ? 12000 : 4200);
    return () => clearTimeout(t);
  }, [toast]);

  const refreshProjectsList = useCallback(async () => {
    const res = await fetch("/api/projects", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setProjectsList(data.projects);
    }
  }, []);

  const loadProject = useCallback(
    async (projectId: number, preserveSelectedFlow = false) => {
      const res = await fetch(`/api/projects/${projectId}`, { cache: "no-store" });
      if (!res.ok) {
        notify("No se pudo cargar el proyecto.", "err");
        return;
      }
      const next: ProjectDetailPayload = await res.json();
      setDetail(next);
      if (!preserveSelectedFlow) {
        setMapLogs(null);
        const preferred =
          next.flows.find((f) => f.status === "FALLIDO") ?? next.flows[0] ?? null;
        setSelectedFlowId(preferred?.id ?? null);
      }
      const nextFix = next.flows.find((f) => f.status !== "OK") ?? null;
      setRepairFlowId((curr) =>
        curr && next.flows.some((f) => f.id === curr && f.status !== "OK")
          ? curr
          : nextFix?.id ?? null
      );
      await refreshProjectsList();
    },
    [notify, refreshProjectsList]
  );

  // Keep the security tab badge fresh before the tab is opened. URL projects
  // never expose security endpoints, so they simply skip this fetch.
  useEffect(() => {
    if (detail.project.mode !== "folder") return;
    let cancelled = false;
    fetch(`/api/projects/${detail.project.id}/security`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        const pending = Array.isArray(data.findings)
          ? data.findings.filter((finding: { status?: string }) => finding.status === "pending").length
          : 0;
        setSecurityPending(pending);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [detail.project.id, detail.project.mode]);

  // `?project=<id>` lets a scripted environment open the right project. It only
  // changes the initial selection: everything else in the workbench stays as is.
  // Deferred one task so the first render is not rewritten while it mounts.
  useEffect(() => {
    const requested = Number(new URLSearchParams(window.location.search).get("project"));
    if (!Number.isInteger(requested) || requested <= 0) return;
    if (requested === initialDetail.project.id) return;
    if (!initialProjects.some((project) => project.id === requested)) return;
    const timer = window.setTimeout(() => void loadProject(requested, false), 0);
    return () => window.clearTimeout(timer);
  }, [initialDetail.project.id, initialProjects, loadProject]);

  // Trigger Layer 1 deterministic full project scan (0 AI tokens)
  const handleRunMapper = async (flowId?: number) => {
    setIsMapping(true);
    try {
      const res = await fetch(`/api/projects/${detail.project.id}/map`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(flowId ? { flowId } : {}),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || "Error al ejecutar el mapeador.", "err");
        return;
      }
      setMapLogs(data.logs);
      await loadProject(detail.project.id, true);
      notify(
        flowId
          ? `Flujo re-verificado en ${data.durationMs}ms · 0 tokens IA`
          : `Mapeo completado: ${data.selectorsFound} selectores · ${data.executedFlows} flujos · 0 tokens IA`,
        "ok"
      );
    } finally {
      setIsMapping(false);
    }
  };

  // Human-in-the-Loop save/edit flow
  const handleSaveFlow = async (
    flowId: number,
    payload: {
      name: string;
      route: string;
      businessRule: string;
      steps: FlowStep[];
      rerun?: boolean;
    }
  ) => {
    const res = await fetch(`/api/flows/${flowId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || "No se pudo guardar el flujo.", "err");
      return;
    }
    await loadProject(detail.project.id, true);
    notify(
      payload.rerun
        ? "Mapa actualizado y verificado (0 tokens IA)."
        : "Cambios humanos guardados en mapa-proyecto.json (0 tokens).",
      "ok"
    );
  };

  const handleCreateFlow = async (payload: {
    name: string;
    category: "happy_path" | "validation" | "navigation" | "visual" | "custom";
    route: string;
    businessRule: string;
    involvedFiles: string[];
    steps: FlowStep[];
  }) => {
    const res = await fetch(`/api/projects/${detail.project.id}/flows`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || "Error creando el flujo.", "err");
      return;
    }
    await loadProject(detail.project.id, true);
    setSelectedFlowId(data.flow.id);
    notify(`Flujo ${data.flow.code} añadido a mapa-proyecto.json (0 tokens).`, "ok");
  };

  const handleDeleteFlow = async (flowId: number) => {
    const res = await fetch(`/api/flows/${flowId}`, { method: "DELETE" });
    if (!res.ok) {
      notify("No se pudo eliminar el flujo.", "err");
      return;
    }
    await loadProject(detail.project.id, false);
    notify("Flujo eliminado del mapa.", "ok");
  };

  // Layer 3 surgical Groq repair
  const handleRunRepair = async (flowId: number, signal?: AbortSignal): Promise<RepairRunRecord | null> => {
    try {
      const res = await fetch("/api/repairs/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({
          flowId,
          model: selectedModel,
          groqApiKey: customGroqKey.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || "No se pudo ejecutar la reparación.", "err");
        return null;
      }
      const r: RepairRunRecord = data.repair;
      notify(
        `${r.flowCode} reparado y verificado OK · ${r.totalTokens.toLocaleString("es-ES")} tok (${r.savingsPercent}% ahorro)`,
        "ai"
      );
      return r;
    } finally {
      // La corrida puede haber terminado en el servidor aunque el panel haya
      // cortado la espera, o puede haber rechazado el pedido porque el flujo ya
      // estaba en OK. En los dos casos el panel tiene que releer la verdad: si
      // no, queda un botón habilitado sobre un flujo que ya no necesita Capa 3.
      await loadProject(detail.project.id, true).catch(() => undefined);
    }
  };

  // Layer 3B: Generate optional Code + UI/UX improvement suggestions (post-green)
  const handleGenerateImprovements = async (scope: "both" | "ui_ux" | "code") => {
    const res = await fetch(`/api/projects/${detail.project.id}/improvements`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scope,
        model: selectedModel,
        groqApiKey: customGroqKey.trim() || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || "No se pudieron generar mejoras.", "err");
      return;
    }
    await loadProject(detail.project.id, true);
    const skipped = Number(data.skippedDuplicates ?? 0);
    if (data.count === 0) {
      notify(
        detail.project.mode === "url"
          ? `No hay hallazgos nuevos: se conservan las recomendaciones existentes${
              skipped > 0 ? ` (${skipped} ya cubiertos)` : ""
            }.`
          : "Ya tienes todas las mejoras sugeridas para los archivos actuales.",
        "ok"
      );
    } else {
      notify(
        `${data.count} mejoras generadas (Código + UI/UX) · ${data.totalTokens.toLocaleString("es-ES")} tok (${data.savingsPercent}% ahorro)${
          skipped > 0 ? ` · ${skipped} duplicados omitidos` : ""
        }`,
        "ai"
      );
    }
  };

  const handleImprovementAction = async (
    id: number,
    action: "apply" | "dismiss" | "restore"
  ) => {
    const res = await fetch(`/api/improvements/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || "No se pudo actualizar la mejora.", "err");
      return;
    }
    await loadProject(detail.project.id, true);
    if (action === "apply") {
      const verified: { code: string; status: string }[] = Array.isArray(data.verified)
        ? data.verified
        : [];
      const verifiedNote =
        verified.length > 0
          ? ` Verificado en Chromium: ${verified.map((v) => `${v.code} → ${v.status}`).join(", ")}.`
          : "";
      if (data.diskWritten) {
        notify(`Mejora aplicada al proyecto en disco.${verifiedNote}`, "ok");
      } else if (data.filePatched) {
        notify(
          "Mejora aplicada solo en la base: no se pudo escribir el archivo en disco.",
          "err"
        );
      } else {
        notify("El bloque original cambió: la mejora no se aplicó.", "err");
      }
    } else if (action === "restore") {
      notify(
        data.diskWritten
          ? "Mejora revertida en el archivo del proyecto (0 tok)."
          : "Mejora devuelta a pendiente (0 tok).",
        "ok"
      );
    } else {
      notify("Sugerencia descartada.", "ok");
    }
  };

  // Atomic rollback
  const handleRollback = async (repairId: number) => {
    const res = await fetch(`/api/repairs/${repairId}/rollback`, { method: "POST" });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || "No se pudo revertir.", "err");
      return;
    }
    await loadProject(detail.project.id, true);
    notify("Parche revertido y flujo re-evaluado deterministamente (0 tokens).", "ok");
  };

  // Edit an external URL project's targets without recreating it.
  const handleUpdateUrls = async (urls: string[]) => {
    const res = await fetch(`/api/projects/${detail.project.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ urls }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || "No se pudieron actualizar las URLs.", "err");
      return;
    }
    await loadProject(detail.project.id, false);
    notify("URLs actualizadas y flujos EXT re-auditados (0 tokens IA).", "ok");
  };

  // Per-project switch for the external provider (Gemini). The machine opt-in
  // still decides whether it can have any effect.
  const handleToggleExternalProvider = async (allow: boolean) => {
    const res = await fetch(`/api/projects/${detail.project.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ allowExternalProvider: allow }),
    });
    if (!res.ok) {
      notify("No se pudo guardar el interruptor del proveedor externo.", "err");
      return;
    }
    await loadProject(detail.project.id, true);
    notify(
      allow
        ? "Este proyecto puede usar el proveedor externo cuando la máquina lo permita."
        : "Este proyecto ya no envía su código a un proveedor externo.",
      "ok"
    );
  };

  // Source file inline edit / restore
  const handleSaveFile = async (fileId: number, content: string, reset = false) => {
    const res = await fetch(`/api/files/${fileId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(reset ? { resetToOriginal: true } : { content }),
    });
    if (!res.ok) {
      notify("Error guardando archivo fuente.", "err");
      return;
    }
    await loadProject(detail.project.id, true);
    notify(
      reset
        ? "Archivo restaurado a su versión original. Ejecuta Mapear para re-verificar."
        : "Archivo guardado y selectores re-indexados (0 tokens).",
      "ok"
    );
  };

  // Create/import new local project
  const handleCreateProject = async (payload: {
    name: string;
    rootPath?: string;
    urls?: string[];
    baseUrl?: string;
    framework: string;
    sampleFileName: string;
    sampleRoute: string;
    sampleCode: string;
  }) => {
    const res = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || "No se pudo conectar el proyecto.", "err");
      return;
    }
    await loadProject(data.project.id, false);
    setActiveTab("mapper");
    notify(`Proyecto "${data.project.name}" mapeado con 0 tokens IA.`, "ok");
  };

  // Architecture roadmap mutations (PostgreSQL persisted)
  const handleToggleAuditTask = async (task: AuditTaskRecord) => {
    const res = await fetch("/api/audit", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: task.id, completed: !task.completed }),
    });
    if (!res.ok) return;
    const { task: updated } = await res.json();
    setAudit((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => (t.id === updated.id ? updated : t)),
    }));
  };

  const handleUpdateAuditNote = async (taskId: number, notes: string) => {
    const res = await fetch("/api/audit", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: taskId, notes }),
    });
    if (!res.ok) return;
    const { task: updated } = await res.json();
    setAudit((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => (t.id === updated.id ? updated : t)),
    }));
    notify("Nota guardada en PostgreSQL.", "ok");
  };

  const handleAddAuditTask = async (payload: {
    phase: number;
    layer: "capa-1" | "capa-2" | "capa-3" | "contrato" | "infra";
    title: string;
    description: string;
    modulePath: string;
    priority: "critica" | "alta" | "media";
    effort: string;
  }) => {
    const res = await fetch("/api/audit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      notify("Error añadiendo hito.", "err");
      return;
    }
    const { task: created } = await res.json();
    setAudit((prev) => ({
      ...prev,
      tasks: [...prev.tasks, created].sort((a, b) => a.phase - b.phase || a.id - b.id),
    }));
    notify("Hito agregado al plan de implementación.", "ok");
  };

  // Live aggregated header metrics
  const okCount = detail.flows.filter((f) => f.status === "OK").length;
  const warnCount = detail.flows.filter((f) => f.status === "ADVERTENCIA").length;
  const failCount = detail.flows.filter((f) => f.status === "FALLIDO").length;
  const pendingCount = warnCount + failCount;
  const totalSelectors = detail.files.reduce(
    (sum, f) => sum + (f.extractedSelectors?.length ?? 0),
    0
  );
  const totalAxeViolations = detail.flows.reduce(
    (s, f) => s + (f.diagnostics?.axeViolations?.length ?? 0),
    0
  );
  const mobileIssueCount = detail.flows.filter(
    (f) => f.diagnostics?.mobileAudit && f.diagnostics.mobileAudit.status !== "OK"
  ).length;
  const pendingSuggestions = (detail.suggestions ?? []).filter(
    (s) => s.status === "pending"
  ).length;
  const repairTokens = detail.repairs.reduce((s, r) => s + r.totalTokens, 0);
  const advisorTokens = (detail.suggestions ?? []).reduce((s, x) => s + x.tokensUsed, 0);
  const totalAiTokens = repairTokens + advisorTokens;
  const avgSaving =
    detail.repairs.length > 0
      ? `${(
          detail.repairs.reduce((s, r) => s + r.savingsPercent, 0) / detail.repairs.length
        ).toFixed(1)}%`
      : "0 tok bugs";

  const navTabs = [
    { id: "mapper" as const, label: "Mapeador", icon: Workflow, badge: undefined as number | undefined },
    { id: "repair" as const, label: "Reparador", icon: Sparkles, badge: pendingCount },
    { id: "improvements" as const, label: "Mejoras IA", icon: Lightbulb, badge: pendingSuggestions },
    ...(detail.project.mode === "folder"
      ? [{ id: "security" as const, label: "Seguridad", icon: ShieldCheck, badge: securityPending }]
      : []),
    { id: "contract" as const, label: "Contrato", icon: FileJson, badge: undefined as number | undefined },
    { id: "audit" as const, label: "Auditoría", icon: GitBranch, badge: undefined as number | undefined },
  ];
  const currentTab: ActiveTab =
    activeTab === "security" && detail.project.mode !== "folder" ? "mapper" : activeTab;

  return (
    <div className="min-h-screen bg-[#0B0D11] text-[#EDF1F7]">
      {/* Fixed Minimalist Top Header */}
      <header className="sticky top-0 z-40 border-b border-[#1C2230] bg-[#0B0D11]/92 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1320px] items-center justify-between gap-3 px-4 sm:px-6">
          {/* Brand + Project Switcher */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-2 shrink-0">
              <TramaLogo className="h-6 w-6" />
              <span className="text-sm font-semibold tracking-tight text-slate-50">
                Telar
              </span>
            </div>

            <span className="text-slate-700 select-none">/</span>

            {/* Clean Project Dropdown */}
            <div className="relative">
              <button
                onClick={() => setProjectMenuOpen((v) => !v)}
                className="inline-flex items-center gap-2 rounded-lg border border-[#22293A] bg-[#121620] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-[#323D54] max-w-[190px] sm:max-w-[230px]"
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    failCount > 0
                      ? "bg-red-400"
                      : warnCount > 0
                        ? "bg-amber-400"
                        : "bg-emerald-400"
                  }`}
                />
                <span className="truncate">{detail.project.name}</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
              </button>

              {projectMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setProjectMenuOpen(false)}
                  />
                  <div className="absolute left-0 z-40 mt-1.5 max-h-[70vh] w-72 overflow-y-auto overscroll-contain rounded-xl border border-[#252E42] bg-[#121620] p-1.5 shadow-2xl">
                    <div className="px-2.5 py-1.5 text-[10px] font-medium uppercase tracking-wider text-slate-500">
                      Proyectos locales
                    </div>
                    {projectsList.map((p) => {
                      const active = p.id === detail.project.id;
                      return (
                        <button
                          key={p.id}
                          onClick={() => {
                            setProjectMenuOpen(false);
                            loadProject(p.id, false);
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                            active
                              ? "bg-[#1C2434] text-slate-50"
                              : "text-slate-300 hover:bg-white/[0.04]"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-medium truncate">{p.name}</div>
                            <div className="font-mono text-[10px] text-slate-500 truncate">
                              {p.rootPath}
                            </div>
                          </div>
                          <span className="shrink-0 font-mono text-[10px] tabular-nums">
                            {p.counts.failed > 0 ? (
                              <span className="text-red-400">{p.counts.failed} fallos</span>
                            ) : p.counts.warning > 0 ? (
                              <span className="text-amber-400">{p.counts.warning} alerta</span>
                            ) : (
                              <span className="text-emerald-400">OK</span>
                            )}
                          </span>
                        </button>
                      );
                    })}
                    <div className="mt-1 border-t border-[#1E2535] pt-1">
                      <button
                        onClick={() => {
                          setProjectMenuOpen(false);
                          setShowNewProject(true);
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/10"
                      >
                        <FolderPlus className="h-3.5 w-3.5" />
                        Conectar nueva carpeta...
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Primary Navigation (Desktop) */}
          <nav className="hidden md:flex items-center gap-1" aria-label="Secciones principales">
            {navTabs.map((tab) => {
              const Icon = tab.icon;
              const active = currentTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  title={
                    tab.id === "security" && tab.badge
                      ? `${tab.badge} hallazgo(s) pendiente(s)`
                      : undefined
                  }
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition whitespace-nowrap shrink-0 ${
                    active
                      ? "bg-[#19202E] text-slate-50"
                      : "text-slate-400 hover:bg-white/[0.03] hover:text-slate-200"
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 ${
                      active
                        ? tab.id === "repair"
                          ? "text-indigo-400"
                          : tab.id === "security"
                            ? "text-red-400"
                            : "text-emerald-400"
                        : "text-slate-500"
                    }`}
                  />
                  <span>
                    {tab.id === "repair" && detail.project.mode === "url"
                      ? "Solo diagnóstico"
                      : tab.label}
                  </span>
                  {typeof tab.badge === "number" && tab.badge > 0 && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 leading-none font-mono text-[10px] tabular-nums ${
                        tab.id === "security"
                          ? "bg-red-500/20 text-red-300"
                          : "bg-indigo-500/20 text-indigo-300"
                      }`}
                    >
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Single Crisp Primary Action: Mapear (0 tokens) */}
          <button
            onClick={() => {
              if (currentTab === "audit") setActiveTab("mapper");
              handleRunMapper();
            }}
            disabled={isMapping}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-[#05140D] transition hover:bg-emerald-400 disabled:opacity-60 whitespace-nowrap"
          >
            <Play className={`h-3.5 w-3.5 fill-current ${isMapping ? "animate-pulse" : ""}`} />
            <span>{isMapping ? "Mapeando..." : "Mapear"}</span>
            <span className="hidden sm:inline rounded bg-[#05140D]/15 px-1.5 py-0.5 font-mono text-[10px]">
              0 tok
            </span>
          </button>
        </div>

        {/* Mobile Tab Strip */}
        <div className="flex md:hidden items-center gap-1 overflow-x-auto border-t border-[#181E2B] px-4 py-1.5">
          {[
            { id: "mapper" as const, label: "Mapeador" },
            {
              id: "repair" as const,
              label:
                detail.project.mode === "url"
                  ? "Solo diagnóstico"
                  : `Reparador${pendingCount > 0 ? ` (${pendingCount})` : ""}`,
            },
            { id: "improvements" as const, label: `Mejoras${pendingSuggestions > 0 ? ` (${pendingSuggestions})` : ""}` },
            ...(detail.project.mode === "folder"
              ? [{ id: "security" as const, label: `Seguridad${securityPending > 0 ? ` (${securityPending})` : ""}` }]
              : []),
            { id: "contract" as const, label: "Contrato" },
            { id: "audit" as const, label: "Auditoría" },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-medium ${
                currentTab === t.id ? "bg-[#1A2130] text-slate-100" : "text-slate-400"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </header>

      {/* Main Centered Studio Container */}
      <main className="mx-auto max-w-[1320px] px-4 py-6 sm:px-6 space-y-5">
        {/* Subtle Single-line Project Status Ribbon (hidden on Audit/Security tabs for pure focus) */}
        {currentTab !== "audit" && currentTab !== "security" && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-[#1D2331] bg-[#10141C] px-4 py-3">
              <div className="text-[11px] text-slate-500">Estado de flujos</div>
              <div className="mt-1 flex items-baseline gap-2.5 font-mono text-sm font-semibold tabular-nums">
                <span className="text-emerald-400">{okCount} OK</span>
                {warnCount > 0 && <span className="text-amber-400">{warnCount} AL</span>}
                {failCount > 0 && <span className="text-red-400">{failCount} ERR</span>}
              </div>
            </div>

            <div className="rounded-xl border border-[#1D2331] bg-[#10141C] px-4 py-3">
              <div className="text-[11px] text-slate-500">Mobile 375px · @axe-core</div>
              <div className="mt-1 flex items-baseline justify-between font-mono tabular-nums">
                <span
                  className={`inline-flex items-center gap-1 text-sm font-semibold ${
                    mobileIssueCount === 0 && totalAxeViolations === 0
                      ? "text-emerald-400"
                      : "text-amber-300"
                  }`}
                >
                  <Smartphone className="h-3.5 w-3.5" />
                  {mobileIssueCount === 0 ? "OK" : `${mobileIssueCount} alerta`}
                </span>
                <span className="text-[11px] text-slate-400">
                  {totalAxeViolations} axe · {totalSelectors} sel.
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-[#1D2331] bg-[#10141C] px-4 py-3">
              <div className="text-[11px] text-slate-500">Capa 1 · Mapeo + PNG</div>
              <div className="mt-1 flex items-baseline justify-between font-mono tabular-nums">
                <span className="inline-flex items-center gap-1 text-sm font-semibold text-emerald-400">
                  <ShieldCheck className="h-3.5 w-3.5" />0 tok
                </span>
                <span className="text-[11px] text-slate-500">{detail.project.mapDurationMs}ms</span>
              </div>
            </div>

            <div className="rounded-xl border border-[#1D2331] bg-[#10141C] px-4 py-3">
              <div className="text-[11px] text-slate-500">Capa 3 · Groq (3A + 3B)</div>
              <div className="mt-1 flex items-baseline justify-between font-mono tabular-nums">
                <span className="text-sm font-semibold text-indigo-300">
                  {totalAiTokens.toLocaleString("es-ES")} tok
                </span>
                <span className="text-[11px] text-emerald-400/90">
                  {detail.repairs.length > 0 ? `${avgSaving} ahorro` : avgSaving}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Active View Surface */}
        {currentTab === "mapper" && (
          <MapperControlView
            project={detail.project}
            flows={detail.flows}
            files={detail.files}
            selectedFlowId={selectedFlowId}
            onSelectFlow={setSelectedFlowId}
            onSaveFlow={handleSaveFlow}
            onCreateFlow={handleCreateFlow}
            onDeleteFlow={handleDeleteFlow}
            onRerunSingleFlow={(flowId) => handleRunMapper(flowId)}
            onSendToRepair={(flowId) => {
              setRepairFlowId(flowId);
              setActiveTab("repair");
            }}
            onEditUrls={() => setShowEditUrls(true)}
            mapLogs={mapLogs}
            onDismissLogs={() => setMapLogs(null)}
            isMapping={isMapping}
          />
        )}

        {currentTab === "repair" && (
          <RepairAgentView
            project={detail.project}
            flows={detail.flows}
            files={detail.files}
            repairs={detail.repairs}
            targetFlowId={repairFlowId}
            onSelectTargetFlow={setRepairFlowId}
            groqEnvConfigured={detail.groqEnvConfigured}
            groqSecondaryConfigured={detail.groqSecondaryConfigured}
            externalProviderConfigured={detail.externalProviderConfigured}
            allowExternalProvider={detail.project.allowExternalProvider}
            onToggleExternalProvider={handleToggleExternalProvider}
            customGroqKey={customGroqKey}
            onChangeGroqKey={setCustomGroqKey}
            selectedModel={selectedModel}
            onChangeModel={setSelectedModel}
            onRunRepair={handleRunRepair}
            onRollback={handleRollback}
            onGoToImprovements={() => setActiveTab("improvements")}
          />
        )}

        {currentTab === "improvements" && (
          <ImprovementsView
            project={detail.project}
            flows={detail.flows}
            suggestions={detail.suggestions ?? []}
            selectedModel={selectedModel}
            onChangeModel={setSelectedModel}
            onGenerate={handleGenerateImprovements}
            onAction={handleImprovementAction}
            onGoToRepair={() => setActiveTab("repair")}
          />
        )}

        {currentTab === "security" && detail.project.mode === "folder" && (
          <SecurityView
            key={detail.project.id}
            project={detail.project}
            notify={notify}
            onPendingChange={setSecurityPending}
          />
        )}

        {currentTab === "contract" && (
          <ContractExplorerView
            project={detail.project}
            files={detail.files}
            flows={detail.flows}
            contract={detail.contract}
            onSaveFile={handleSaveFile}
          />
        )}

        {currentTab === "audit" && (
          <ArchitectureAuditView
            audit={audit}
            onToggleTask={handleToggleAuditTask}
            onUpdateNote={handleUpdateAuditNote}
            onAddTask={handleAddAuditTask}
          />
        )}
      </main>

      {/* Modals */}
      <ProjectModal
        open={showNewProject}
        onClose={() => setShowNewProject(false)}
        onCreate={handleCreateProject}
      />
      {showEditUrls && detail.project.mode === "url" && (
        <EditUrlsModal
          open
          projectName={detail.project.name}
          initialUrls={detail.project.urls}
          onClose={() => setShowEditUrls(false)}
          onSave={handleUpdateUrls}
        />
      )}

      {/* Crisp Subtle Bottom Toast */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 max-w-md rounded-xl border px-4 py-2.5 text-xs font-medium shadow-2xl backdrop-blur-md transition ${
            toast.tone === "err"
              ? "border-red-500/35 bg-[#1D1115]/95 text-red-200"
              : toast.tone === "ai"
                ? "border-indigo-500/35 bg-[#141528]/95 text-indigo-100"
                : "border-emerald-500/35 bg-[#0D1A16]/95 text-emerald-100"
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
