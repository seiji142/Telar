"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Code2,
  FileCode2,
  Play,
  RotateCcw,
  ShieldCheck,
  X,
} from "lucide-react";
import { findActiveProposedRun } from "@/lib/security/dedupe";
import {
  FINDINGS_PAGE_SIZE,
  buildPageIndex,
  paginateItems,
} from "@/lib/security/finding-pagination";
import type {
  ProjectRecord,
  SecurityFindingView,
  SecurityOverviewPayload,
  SecurityPatchRunView,
  SecurityScanView,
} from "@/components/types";

type Severity = "critico" | "alto" | "medio" | "bajo";
type SecurityModuleId = "sast" | "passive" | "xss" | "deps" | "engines";

const MODULES: Array<{ id: SecurityModuleId; label: string; detail: string }> = [
  { id: "sast", label: "Secretos y patrones inseguros", detail: "SAST · archivo:línea · valores enmascarados" },
  { id: "passive", label: "Headers, cookies y CORS", detail: "pasivo sobre la app local" },
  {
    id: "xss",
    label: "DAST local acotado",
    detail: "XSS reflejado · GET y formularios GET · marcador benigno",
  },
  {
    id: "deps",
    label: "Dependencias (OSV / npm audit)",
    detail: "lockfile · OSV-Scanner preferido o npm audit · solo metadatos del lockfile",
  },
  {
    id: "engines",
    label: "Motores locales (Semgrep, gitleaks, ZAP)",
    detail: "binarios de versión fijada · sin autoactualización · diagnóstico sin parche",
  },
];

const EXCLUDED_MODULES = [
  { label: "Fuerza bruta / diccionarios", detail: "no incluido: ruido y riesgo de bloqueo" },
  { label: "Escaneo de puertos / red", detail: "fuera de alcance de este módulo" },
  { label: "SQLi, POST y XSS almacenado", detail: "para fases siguientes" },
  { label: "TLS/HSTS y análisis de red externa", detail: "requieren HTTPS/red externa" },
];

const SEVERITY_ORDER: Severity[] = ["critico", "alto", "medio", "bajo"];

const SEVERITY_STYLES: Record<Severity, { badge: string; border: string; label: string; dot: string }> = {
  critico: {
    badge: "border-red-500/40 bg-red-500/15 text-red-200",
    border: "border-red-500/35",
    label: "Crítico",
    dot: "bg-red-400",
  },
  alto: {
    badge: "border-amber-500/40 bg-amber-500/15 text-amber-200",
    border: "border-amber-500/30",
    label: "Alto",
    dot: "bg-amber-400",
  },
  medio: {
    badge: "border-sky-500/40 bg-sky-500/15 text-sky-200",
    border: "border-sky-500/25",
    label: "Medio",
    dot: "bg-sky-400",
  },
  bajo: {
    badge: "border-slate-500/40 bg-slate-500/15 text-slate-300",
    border: "border-slate-500/25",
    label: "Bajo",
    dot: "bg-slate-400",
  },
};

const FINDING_STATUS_LABEL: Record<string, string> = {
  pending: "Pendiente",
  dismissed: "Descartado",
  resolved: "Resuelto",
  patched: "Aplicado",
};

const PATCH_STATUS_STYLE: Record<string, string> = {
  proposed: "border-indigo-500/40 bg-indigo-500/15 text-indigo-200",
  applied: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200",
  failed: "border-red-500/40 bg-red-500/15 text-red-200",
  reverted: "border-amber-500/40 bg-amber-500/15 text-amber-200",
};

const SCAN_STATUS_LABEL: Record<string, string> = {
  completed: "completado",
  partial: "parcial",
  failed: "fallido",
  rejected: "rechazado",
};

function kindLabel(kind: string): string {
  if (kind === "sast-secret") return "SAST · secretos";
  if (kind === "sast-pattern") return "SAST · patrones inseguros";
  if (kind === "xss-reflected") return "DAST · XSS reflejado";
  if (kind === "passive") return "PASIVO · headers y cookies";
  if (kind === "deps-vulnerability") return "DEPENDENCIAS · OSV / npm audit";
  if (kind === "engine-sast") return "MOTOR · Semgrep";
  if (kind === "engine-secret") return "MOTOR · gitleaks";
  if (kind === "engine-zap") return "MOTOR · ZAP baseline";
  if (kind.startsWith("engine")) return "MOTOR · diagnóstico";
  if (kind.startsWith("deps")) return "DEPENDENCIAS · diagnóstico";
  return kind;
}

function isLoopbackBaseUrl(baseUrl: string): { ok: boolean; host: string; label: string } {
  try {
    const url = new URL(baseUrl);
    const host = url.hostname.replace(/^\[(.*)\]$/, "$1").toLowerCase();
    const loopback = host === "127.0.0.1" || host === "localhost" || host === "::1";
    return { ok: loopback, host: url.host, label: loopback ? `${url.host}` : `${url.host} (no loopback)` };
  } catch {
    return { ok: false, host: baseUrl, label: "URL inválida" };
  }
}

function formatTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("es-ES", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function severityOf(finding: SecurityFindingView): Severity {
  return (SEVERITY_ORDER as string[]).includes(finding.severity) ? (finding.severity as Severity) : "bajo";
}

function FindingsPagination({
  page,
  totalPages,
  startIndex,
  endIndex,
  total,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
  total: number;
  onPageChange: (page: number) => void;
}) {
  const pages = buildPageIndex(totalPages, page);
  return (
    <nav
      aria-label="Paginación de hallazgos"
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#1F2A3B] bg-black/20 px-3 py-2 text-[11px] text-slate-400"
    >
      <span>
        Mostrando <span className="font-mono text-slate-200">{startIndex}–{endIndex}</span> de{" "}
        <span className="font-mono text-slate-200">{total}</span>
      </span>
      {totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-center gap-1">
          <button
            type="button"
            aria-label="Página anterior"
            onClick={() => onPageChange(page - 1)}
            disabled={page <= 1}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#2A3447] text-slate-300 transition hover:border-slate-500 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-35"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          {pages.map((value, index) =>
            value === "ellipsis" ? (
              <span key={`ellipsis-${index}`} className="px-1 font-mono text-slate-600">
                …
              </span>
            ) : (
              <button
                key={value}
                type="button"
                aria-label={`Página ${value}`}
                aria-current={value === page ? "page" : undefined}
                onClick={() => onPageChange(value)}
                className={`inline-flex h-7 min-w-7 items-center justify-center rounded-md border px-1.5 font-mono text-[11px] transition ${
                  value === page
                    ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-200"
                    : "border-[#2A3447] text-slate-400 hover:border-slate-500 hover:text-slate-100"
                }`}
              >
                {value}
              </button>
            )
          )}
          <button
            type="button"
            aria-label="Página siguiente"
            onClick={() => onPageChange(page + 1)}
            disabled={page >= totalPages}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#2A3447] text-slate-300 transition hover:border-slate-500 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-35"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </nav>
  );
}

function emptyOverview(): SecurityOverviewPayload {
  return { latestScan: null, scans: [], findings: [], patchRuns: [] };
}

interface SecurityViewProps {
  project: ProjectRecord;
  notify: (text: string, tone?: "ok" | "ai" | "err") => void;
  onPendingChange: (count: number) => void;
}

export function SecurityView({ project, notify, onPendingChange }: SecurityViewProps) {
  const [overview, setOverview] = useState<SecurityOverviewPayload>(emptyOverview);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authorized, setAuthorized] = useState(false);
  const [moduleSelection, setModuleSelection] = useState<Record<SecurityModuleId, boolean>>({
    sast: true,
    passive: true,
    xss: true,
    deps: false,
    engines: false,
  });
  const [scanning, setScanning] = useState(false);
  const [severityFilter, setSeverityFilter] = useState<"all" | Severity>("all");
  const [showClosed, setShowClosed] = useState(false);
  const [findingPage, setFindingPage] = useState(1);
  const [expandedEvidenceId, setExpandedEvidenceId] = useState<number | null>(null);
  const [busyFindingId, setBusyFindingId] = useState<number | null>(null);
  const [proposingFindingId, setProposingFindingId] = useState<number | null>(null);
  const [busyRunId, setBusyRunId] = useState<number | null>(null);
  const [confirmingRunId, setConfirmingRunId] = useState<number | null>(null);

  const baseInfo = useMemo(() => isLoopbackBaseUrl(project.baseUrl), [project.baseUrl]);

  const loadOverview = useCallback(async () => {
    try {
      setLoadError(null);
      const res = await fetch(`/api/projects/${project.id}/security`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoadError(data.error || "No se pudo cargar la pestaña Seguridad.");
        return;
      }
      setOverview({
        latestScan: data.latestScan ?? null,
        scans: data.scans ?? [],
        findings: data.findings ?? [],
        patchRuns: data.patchRuns ?? [],
      });
    } catch {
      setLoadError("No se pudo cargar la pestaña Seguridad.");
    } finally {
      setLoading(false);
    }
  }, [project.id]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadOverview(), 0);
    return () => window.clearTimeout(timer);
  }, [loadOverview]);

  useEffect(() => {
    onPendingChange(overview.findings.filter((finding) => finding.status === "pending").length);
  }, [overview.findings, onPendingChange]);

  const findings = overview.findings;
  const pendingFindings = findings.filter((finding) => finding.status === "pending");
  const closedCount = findings.filter((finding) => finding.status !== "pending").length;
  // Main list shows actionable findings; applied/resolved/dismissed are kept
  // available behind "Ver cerrados" so apply/revert/re-apply stays visible.
  const filterBase = findings.filter(
    (finding) => showClosed || finding.status === "pending"
  );
  const visibleFindings = filterBase
    .filter((finding) => severityFilter === "all" || finding.severity === severityFilter)
    .slice()
    .sort((a, b) => {
      const rank = SEVERITY_ORDER.indexOf(severityOf(a)) - SEVERITY_ORDER.indexOf(severityOf(b));
      if (rank !== 0) return rank;
      const statusRank = (status: string) =>
        status === "pending" ? 0 : status === "patched" ? 1 : status === "resolved" ? 2 : 3;
      return statusRank(a.status) - statusRank(b.status) || b.id - a.id;
    });

  const counts: Record<Severity, number> = { critico: 0, alto: 0, medio: 0, bajo: 0 };
  const findingsPage = paginateItems(visibleFindings, findingPage, FINDINGS_PAGE_SIZE);
  for (const finding of pendingFindings) counts[severityOf(finding)] += 1;
  const filterCounts: Record<Severity, number> = { critico: 0, alto: 0, medio: 0, bajo: 0 };
  for (const finding of filterBase) filterCounts[severityOf(finding)] += 1;

  const pendingCount = pendingFindings.length;
  const appliedCount = findings.filter((finding) => finding.status === "patched").length;
  const resolvedCount = findings.filter((finding) => finding.status === "resolved").length;
  const activeProposals = useMemo(() => {
    const map = new Map<number, SecurityPatchRunView>();
    for (const finding of findings) {
      const run = findActiveProposedRun(overview.patchRuns, finding.id);
      if (run) map.set(finding.id, run);
    }
    return map;
  }, [findings, overview.patchRuns]);
  const latest = overview.latestScan;
  const engineSummaries = Object.values(latest?.summary?.engines ?? {});
  const maxRequests = latest?.summary?.limits?.maxRequests ?? 120;
  const selectedModules = MODULES.map((module) => module.id).filter((id) => moduleSelection[id]);

  const handleScan = async () => {
    if (!authorized) {
      notify("Marcá la confirmación de autorización antes de escanear.", "err");
      return;
    }
    if (!baseInfo.ok) {
      notify("El escaneo activo solo puede apuntar a loopback (127.0.0.1, localhost o ::1).", "err");
      return;
    }
    if (selectedModules.length === 0) {
      notify("Elegí al menos un módulo del alcance.", "err");
      return;
    }
    setScanning(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/security/scan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ modules: selectedModules, authorized: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "No se pudo ejecutar el escaneo de seguridad.", "err");
        await loadOverview();
        return;
      }
      setOverview((current) => ({
        latestScan: data.scan ?? current.latestScan,
        scans: data.scans ?? (data.scan ? [data.scan, ...current.scans] : current.scans),
        findings: data.findings ?? current.findings,
        patchRuns: data.patchRuns ?? current.patchRuns,
      }));
      const total = Array.isArray(data.findings) ? data.findings.length : 0;
      const created = Number(data.created ?? 0);
      const updated = Number(data.updated ?? 0);
      const resolved = Number(data.resolved ?? 0);
      const statusWord = data.resultStatus ? SCAN_STATUS_LABEL[data.resultStatus] ?? data.resultStatus : "";
      notify(
        `Escaneo ${statusWord}: ${total} hallazgo(s) · ${created} nuevo(s), ${updated} actualizado(s), ${resolved} resuelto(s).`,
        "ok"
      );
    } catch {
      notify("No se pudo ejecutar el escaneo de seguridad.", "err");
    } finally {
      setScanning(false);
    }
  };

  const handleFindingAction = async (findingId: number, action: "dismiss" | "restore") => {
    setBusyFindingId(findingId);
    try {
      const res = await fetch(`/api/security/findings/${findingId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "No se pudo actualizar el hallazgo.", "err");
        return;
      }
      await loadOverview();
      notify(action === "dismiss" ? "Hallazgo descartado." : "Hallazgo restaurado a pendiente.", "ok");
    } catch {
      notify("No se pudo actualizar el hallazgo.", "err");
    } finally {
      setBusyFindingId(null);
    }
  };

  const handleProposePatch = async (finding: SecurityFindingView) => {
    if (!finding.filePath || !finding.line) return;
    setProposingFindingId(finding.id);
    try {
      const res = await fetch(`/api/security/findings/${finding.id}/propose-patch`, {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "No se pudo proponer el parche de seguridad.", "err");
      } else {
        notify("Parche propuesto en worktree aislado. Revisá el diff y aplicalo con confirmación.", "ai");
      }
      await loadOverview();
    } catch {
      notify("No se pudo proponer el parche de seguridad.", "err");
    } finally {
      setProposingFindingId(null);
    }
  };

  const handleApplyPatch = async (run: SecurityPatchRunView) => {
    setBusyRunId(run.id);
    try {
      const res = await fetch(`/api/security/patch-runs/${run.id}/apply`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "El parche no superó el gate o la verificación; se revirtió.", "err");
        setConfirmingRunId(null);
        await loadOverview();
        return;
      }
      notify("Parche aplicado, compilado y verificado: el hallazgo quedó resuelto.", "ok");
      setConfirmingRunId(null);
      await loadOverview();
    } catch {
      notify("No se pudo aplicar el parche de seguridad.", "err");
    } finally {
      setBusyRunId(null);
    }
  };

  const handleRollbackPatch = async (run: SecurityPatchRunView) => {
    setBusyRunId(run.id);
    try {
      const res = await fetch(`/api/security/patch-runs/${run.id}/rollback`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "No se pudo revertir el parche.", "err");
        await loadOverview();
        return;
      }
      notify("Parche revertido: se restauraron los bytes anteriores y el hallazgo volvió a pendiente.", "ok");
      await loadOverview();
    } catch {
      notify("No se pudo revertir el parche.", "err");
    } finally {
      setBusyRunId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Banner de autorización y guardrails */}
      <section className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.04] p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-300">
                <ShieldCheck className="h-4 w-4" />
              </span>
              <h2 className="text-sm font-semibold text-slate-100">Security QA local</h2>
              <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                entorno autorizado
              </span>
            </div>
            <p className="max-w-3xl text-xs leading-relaxed text-slate-300">
              Escanea tu proyecto <span className="font-medium text-slate-100">{project.name}</span> local en{" "}
              <span className="font-mono text-emerald-300">{project.baseUrl}</span>: secretos y patrones inseguros en el
              código, headers/cookies, DAST acotado con payloads benignos, dependencias y motores locales de versión
              fijada. No exfiltra código ni toca hosts fuera de loopback: las dependencias consultan solo metadatos del
              lockfile y los motores no se autoactualizan.
            </p>
            <div className="flex flex-wrap items-center gap-1.5 pt-1 font-mono text-[10px]">
              <span className="rounded-full border border-emerald-500/25 bg-black/20 px-2 py-0.5 text-emerald-300">
                ✓ mode = folder
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 ${
                  baseInfo.ok
                    ? "border-emerald-500/25 bg-black/20 text-emerald-300"
                    : "border-red-500/35 bg-red-500/10 text-red-200"
                }`}
              >
                {baseInfo.ok ? `✓ ${baseInfo.label}` : `✗ ${baseInfo.label}`}
              </span>
              <span className="rounded-full border border-[#263044] bg-black/20 px-2 py-0.5 text-slate-400">
                máx. {maxRequests} requests
              </span>
              <span className="rounded-full border border-[#263044] bg-black/20 px-2 py-0.5 text-slate-400">
                payloads versionados
              </span>
              <span className="rounded-full border border-[#263044] bg-black/20 px-2 py-0.5 text-slate-400">
                sin fuerza bruta
              </span>
              <span className="rounded-full border border-[#263044] bg-black/20 px-2 py-0.5 text-slate-400">
                sin escaneo de puertos
              </span>
            </div>
          </div>

          <div className="flex w-full flex-col gap-2 sm:w-auto lg:items-end">
            <label className="flex items-start gap-2 rounded-lg border border-[#243144] bg-[#0B0F16] px-3 py-2 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={authorized}
                onChange={(event) => setAuthorized(event.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 accent-emerald-500"
              />
              <span>
                Confirmo que soy dueño de este entorno local y autorizo el escaneo activo acotado.
              </span>
            </label>
            <button
              type="button"
              onClick={handleScan}
              disabled={scanning || !authorized || !baseInfo.ok || selectedModules.length === 0}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-[#05140D] transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Play className={`h-3.5 w-3.5 fill-current ${scanning ? "animate-pulse" : ""}`} />
              {scanning ? "Escaneando..." : "Escanear ahora"}
              <span className="rounded bg-[#05140D]/15 px-1.5 py-0.5 font-mono text-[10px]">0 tok</span>
            </button>
            <div className="text-right font-mono text-[10px] leading-relaxed text-slate-500">
              {latest ? (
                <>
                  último: {formatTime(latest.createdAt)} · {formatDuration(latest.durationMs)}
                  <br />
                  {latest.requestsUsed} / {maxRequests} req
                </>
              ) : (
                <>sin escaneos todavía</>
              )}
            </div>
          </div>
        </div>
      </section>

      {loadError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-200"
        >
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="rounded-lg border border-red-400/40 px-2.5 py-1 text-red-100 hover:bg-red-500/20"
          >
            Reintentar
          </button>
        </div>
      )}

      {/* Métricas */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#1D2331] bg-[#10141C] px-4 py-3">
          <div className="text-[11px] text-slate-500">Hallazgos de seguridad</div>
          <div className="mt-1 flex flex-wrap items-baseline gap-2 font-mono text-sm font-semibold tabular-nums">
            {counts.critico > 0 && <span className="text-red-300">{counts.critico} crítico</span>}
            {counts.alto > 0 && <span className="text-amber-300">{counts.alto} altos</span>}
            {counts.critico === 0 && counts.alto === 0 && (
              <span className={pendingCount === 0 ? "text-emerald-400" : "text-sky-300"}>
                {pendingCount === 0
                  ? findings.length === 0
                    ? "Sin hallazgos"
                    : "Sin pendientes"
                  : "Sin críticos"}
              </span>
            )}
          </div>
          <div className="mt-0.5 text-[10px] text-slate-500">
            {pendingCount} pendientes de {findings.length} totales
          </div>
        </div>
        <div className="rounded-xl border border-[#1D2331] bg-[#10141C] px-4 py-3">
          <div className="text-[11px] text-slate-500">Último escaneo</div>
          <div className="mt-1 font-mono text-sm font-semibold text-slate-100 tabular-nums">
            {latest ? `${latest.requestsUsed} / ${maxRequests} req` : "—"}
          </div>
          <div className="mt-0.5 text-[10px] text-slate-500">
            {latest
              ? `${SCAN_STATUS_LABEL[latest.status] ?? latest.status} · ${formatDuration(latest.durationMs)}`
              : "todavía no corrió"}
          </div>
        </div>
        <div className="rounded-xl border border-[#1D2331] bg-[#10141C] px-4 py-3">
          <div className="text-[11px] text-slate-500">Alcance activo</div>
          <div className="mt-1 font-mono text-sm font-semibold text-emerald-400">solo loopback</div>
          <div className="mt-0.5 text-[10px] text-slate-500">payloads benignos versionados</div>
        </div>
        <div className="rounded-xl border border-[#1D2331] bg-[#10141C] px-4 py-3">
          <div className="text-[11px] text-slate-500">Estado de remediación</div>
          <div className="mt-1 font-mono text-sm font-semibold text-slate-100 tabular-nums">
            {pendingCount} pendientes
          </div>
          <div className="mt-0.5 text-[10px] text-slate-500">
            {appliedCount} aplicados · {resolvedCount} resueltos
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Hallazgos */}
        <section className="space-y-3 lg:col-span-8">
          <div className="rounded-xl border border-[#1F2533] bg-[#11151D]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2432] px-4 py-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">Hallazgos de seguridad</h3>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Ordenados por severidad · cada uno con archivo:línea, evidencia y solución sugerida
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1 text-[11px]">
                {(["all", ...SEVERITY_ORDER] as const).map((severity) => {
                  const active = severityFilter === severity;
                  const label =
                    severity === "all"
                      ? `Todos ${filterBase.length}`
                      : `${SEVERITY_STYLES[severity].label} ${filterCounts[severity]}`;
                  return (
                    <button
                      key={severity}
                      type="button"
                      onClick={() => {
                        setSeverityFilter(severity);
                        setFindingPage(1);
                      }}
                      className={`rounded-md px-2 py-1 transition ${
                        active ? "bg-[#1C2434] text-slate-50" : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1A202D] px-4 py-2 text-[11px] text-slate-400">
              <span>
                {latest
                  ? `Último escaneo: ${SCAN_STATUS_LABEL[latest.status] ?? latest.status} · módulos ${Object.entries(latest.summary.moduleStatus ?? {})
                      .map(([name, status]) => `${name}:${status}`)
                      .join(" · ") || "—"}`
                  : "Sin escaneo ejecutado"}
              </span>
              {closedCount > 0 && (
                <label
                  className="inline-flex items-center gap-1.5"
                  title="Incluye hallazgos aplicados, resueltos y descartados"
                >
                  <input
                    type="checkbox"
                    checked={showClosed}
                    onChange={(event) => {
                      setShowClosed(event.target.checked);
                      setFindingPage(1);
                    }}
                    className="h-3.5 w-3.5 accent-slate-400"
                  />
                  Ver cerrados ({closedCount})
                </label>
              )}
            </div>

            <div className="space-y-3 p-4">
              {loading ? (
                <div className="rounded-lg border border-dashed border-[#263044] px-4 py-8 text-center text-xs text-slate-400">
                  Cargando estado de seguridad...
                </div>
              ) : !latest ? (
                <div className="rounded-lg border border-dashed border-[#263044] px-4 py-8 text-center text-xs text-slate-400">
                  Todavía no hay escaneo de seguridad para este proyecto. Confirmá la autorización y usá{" "}
                  <span className="font-medium text-slate-200">Escanear ahora (0 tok)</span>.
                </div>
              ) : latest.status === "rejected" ? (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/[0.06] px-4 py-6 text-center text-xs text-amber-200">
                  El último intento de escaneo fue rechazado por el guardrail:{" "}
                  {latest.summary?.reason ?? "sin motivo registrado"}. No se navegó ni se ejecutó ningún probe.
                </div>
              ) : visibleFindings.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#263044] px-4 py-8 text-center space-y-2">
                  <p className="text-xs text-slate-300">
                    {!showClosed && closedCount > 0 && severityFilter === "all"
                      ? `No hay hallazgos pendientes. Hay ${closedCount} cerrado(s) o descartado(s): marcá "Ver cerrados" para revisarlos.`
                      : severityFilter === "all"
                        ? `El último escaneo (${latest.status}) no encontró hallazgos en los módulos ejecutados.`
                        : `No hay hallazgos visibles con severidad ${SEVERITY_STYLES[severityFilter].label}.`}
                  </p>
                  {(latest.summary.skippedModules && Object.keys(latest.summary.skippedModules).length > 0) && (
                    <div className="mx-auto max-w-xl space-y-1 text-[11px] text-amber-200/90">
                      {Object.entries(latest.summary.skippedModules).map(([moduleName, reason]) => (
                        <div key={moduleName}>
                          <span className="font-mono">{moduleName}</span>: {reason}
                        </div>
                      ))}
                    </div>
                  )}
                  {latest.summary.blockedRequests && latest.summary.blockedRequests.length > 0 && (
                    <p className="text-[11px] text-slate-500">
                      Requests externos bloqueados: {latest.summary.blockedRequests.length}
                    </p>
                  )}
                </div>
              ) : (
                <>
                  <FindingsPagination
                    page={findingsPage.page}
                    totalPages={findingsPage.totalPages}
                    startIndex={findingsPage.startIndex}
                    endIndex={findingsPage.endIndex}
                    total={visibleFindings.length}
                    onPageChange={setFindingPage}
                  />
                  {findingsPage.items.map((finding) => {
                  const severity = severityOf(finding);
                  const style = SEVERITY_STYLES[severity];
                  const evidenceOpen = expandedEvidenceId === finding.id;
                  const activeProposal = activeProposals.get(finding.id) ?? null;
                  const engineOnly =
                    finding.kind.startsWith("deps") || finding.kind.startsWith("engine");
                  const canPropose =
                    !engineOnly &&
                    finding.status === "pending" &&
                    Boolean(finding.filePath) &&
                    Boolean(finding.line) &&
                    !activeProposal;
                  const proposeReason = engineOnly
                    ? "Hallazgo de dependencia o motor local externo: solo diagnóstico en este slice; Proponer parche está deshabilitado."
                    : activeProposal
                      ? `Ya hay un parche propuesto para este hallazgo (run #${activeProposal.id}).`
                      : !finding.filePath || !finding.line
                        ? "Sin archivo:línea resoluble: no se puede proponer parche."
                        : finding.status !== "pending"
                          ? `El hallazgo está en estado ${FINDING_STATUS_LABEL[finding.status] ?? finding.status}.`
                          : undefined;
                  return (
                    <article key={finding.id} className={`rounded-xl border ${style.border} bg-[#0D1118] p-4`}>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${style.badge}`}>
                              {style.label}
                            </span>
                            <span className="rounded-full border border-[#263044] bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] text-slate-400">
                              {kindLabel(finding.kind)}
                            </span>
                            <span className="rounded-full border border-[#263044] bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] text-slate-400">
                              confianza {finding.confidence}
                            </span>
                            <span className="font-mono text-[10px] text-slate-500">
                              {finding.code}
                              {finding.route ? ` · GET ${finding.route}` : ""}
                            </span>
                            {finding.status !== "pending" && (
                              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-200">
                                {FINDING_STATUS_LABEL[finding.status] ?? finding.status}
                              </span>
                            )}
                          </div>
                          <h4 className="text-sm font-semibold text-slate-100">{finding.title}</h4>
                          <div className="font-mono text-[11px] text-slate-400">
                            {finding.filePath
                              ? `${finding.filePath}${finding.line ? `:${finding.line}` : ""}`
                              : finding.route
                                ? `ruta ${finding.route}`
                                : "sin archivo:línea resoluble"}
                            {finding.evidence?.summary ? ` · ${finding.evidence.summary}` : ""}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setExpandedEvidenceId(evidenceOpen ? null : finding.id)}
                          aria-expanded={evidenceOpen}
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#2A3447] bg-[#141B26] px-3 py-1.5 text-[11px] font-medium text-slate-200 hover:border-slate-500"
                        >
                          {evidenceOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                          {evidenceOpen ? "Ocultar evidencia" : "Ver evidencia"}
                        </button>
                      </div>

                      {finding.evidence?.plainDescription && (
                        <div className="mt-3 rounded-lg border border-sky-500/20 bg-sky-500/[0.04] px-3 py-2.5">
                          <div className="text-[10px] font-semibold uppercase tracking-wide text-sky-300/80">
                            En simple
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-slate-300">
                            {String(finding.evidence.plainDescription)}
                          </p>
                        </div>
                      )}

                      {evidenceOpen && (
                        <div className="mt-3 space-y-2 rounded-lg border border-[#1F2A3B] bg-[#080C12] p-3 text-[11px] text-slate-300">
                          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                            {finding.evidence?.request && (
                              <div className="rounded border border-[#1B2433] bg-black/30 p-2">
                                <div className="mb-1 font-mono text-[10px] uppercase tracking-wide text-slate-500">
                                  Request
                                </div>
                                <div className="font-mono break-all text-emerald-300">
                                  {finding.evidence.request.method} {finding.evidence.request.url}
                                </div>
                                {finding.evidence.request.query && (
                                  <pre className="mt-1 max-h-28 overflow-auto whitespace-pre-wrap break-all text-[10px] text-slate-400">
                                    {JSON.stringify(finding.evidence.request.query, null, 2)}
                                  </pre>
                                )}
                              </div>
                            )}
                            {finding.evidence?.response && (
                              <div className="rounded border border-[#1B2433] bg-black/30 p-2">
                                <div className="mb-1 font-mono text-[10px] uppercase tracking-wide text-slate-500">
                                  Respuesta observada
                                </div>
                                <div className="font-mono text-slate-200">HTTP {finding.evidence.response.status}</div>
                                {finding.evidence.response.contentType && (
                                  <div className="font-mono text-[10px] text-slate-500">
                                    {finding.evidence.response.contentType}
                                  </div>
                                )}
                                {finding.evidence.response.headers && (
                                  <pre className="mt-1 max-h-28 overflow-auto whitespace-pre-wrap break-all text-[10px] text-slate-400">
                                    {JSON.stringify(finding.evidence.response.headers, null, 2)}
                                  </pre>
                                )}
                              </div>
                            )}
                          </div>
                          {(finding.evidence?.dom || finding.evidence?.rawFragment || finding.evidence?.snippet) && (
                            <div className="rounded border border-[#1B2433] bg-black/30 p-2">
                              <div className="mb-1 font-mono text-[10px] uppercase tracking-wide text-slate-500">
                                Fragmento/DOM
                              </div>
                              <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all font-mono text-[10px] text-amber-200">
                                {String(finding.evidence.dom ?? finding.evidence.rawFragment ?? finding.evidence.snippet)}
                              </pre>
                            </div>
                          )}
                          {finding.evidence?.maskedValue && (
                            <div className="rounded border border-[#1B2433] bg-black/30 p-2 font-mono text-[10px] text-rose-200">
                              valor enmascarado: {String(finding.evidence.maskedValue)}
                            </div>
                          )}
                          {finding.evidence?.capturePath && (
                            <div className="font-mono text-[10px] text-slate-500">
                              captura: {String(finding.evidence.capturePath)}
                            </div>
                          )}
                          <details className="text-[10px] text-slate-500">
                            <summary className="cursor-pointer select-none text-slate-400">Evidencia JSON</summary>
                            <pre className="mt-1 max-h-56 overflow-auto whitespace-pre-wrap break-all font-mono">
                              {JSON.stringify(finding.evidence ?? {}, null, 2)}
                            </pre>
                          </details>
                        </div>
                      )}

                      <div className="mt-3 space-y-1 border-t border-[#1A2230] pt-3">
                        <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                          Solución sugerida
                        </div>
                        <p className="text-xs leading-relaxed text-slate-300">{finding.remediation}</p>
                        <p className="text-[11px] leading-relaxed text-slate-500">{finding.rationale}</p>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                        {finding.status === "dismissed" ? (
                          <button
                            type="button"
                            onClick={() => void handleFindingAction(finding.id, "restore")}
                            disabled={busyFindingId === finding.id}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2A3447] bg-[#141B26] px-3 py-1.5 text-xs text-slate-200 hover:border-slate-500 disabled:opacity-50"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            {busyFindingId === finding.id ? "Restaurando..." : "Restaurar"}
                          </button>
                        ) : finding.status === "pending" ? (
                          <button
                            type="button"
                            onClick={() => void handleFindingAction(finding.id, "dismiss")}
                            disabled={busyFindingId === finding.id}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2A3447] bg-[#141B26] px-3 py-1.5 text-xs text-slate-200 hover:border-slate-500 disabled:opacity-50"
                          >
                            <X className="h-3.5 w-3.5" />
                            {busyFindingId === finding.id ? "Descartando..." : "Descartar"}
                          </button>
                        ) : null}
                        <span title={proposeReason}>
                          <button
                            type="button"
                            onClick={() => void handleProposePatch(finding)}
                            disabled={!canPropose || proposingFindingId === finding.id || busyFindingId !== null}
                            title={proposeReason}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/20 disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            <Code2 className="h-3.5 w-3.5" />
                            {proposingFindingId === finding.id
                              ? "Proponiendo..."
                              : activeProposal
                                ? "Parche propuesto"
                                : "Proponer parche"}
                          </button>
                        </span>
                      </div>
                      {(engineOnly || (!canPropose && finding.status === "pending")) && proposeReason && (
                        <p className="mt-1 break-words text-right text-[10px] text-slate-500">{proposeReason}</p>
                      )}
                    </article>
                  );
                })}
                  <FindingsPagination
                    page={findingsPage.page}
                    totalPages={findingsPage.totalPages}
                    startIndex={findingsPage.startIndex}
                    endIndex={findingsPage.endIndex}
                    total={visibleFindings.length}
                    onPageChange={setFindingPage}
                  />
                </>
              )}
            </div>
          </div>

          {/* Patch runs */}
          <div className="rounded-xl border border-[#1F2533] bg-[#11151D]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2432] px-4 py-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">Parches de seguridad</h3>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Propuestos en worktree con gate `tsc`; la carpeta real solo cambia con Aplicar.
                </p>
              </div>
              <span className="font-mono text-[10px] text-slate-500">{overview.patchRuns.length} run(s)</span>
            </div>
            <div className="space-y-3 p-4">
              {overview.patchRuns.length === 0 ? (
                <p className="rounded-lg border border-dashed border-[#263044] px-4 py-5 text-center text-xs text-slate-400">
                  Todavía no hay parches propuestos. Usá <span className="text-slate-200">Proponer parche</span> en un
                  hallazgo con archivo:línea resoluble.
                </p>
              ) : (
                overview.patchRuns.map((run) => {
                  const finding = findings.find((item) => item.id === run.findingId);
                  const gateOk = run.gate?.status === "ok" || run.gate?.status === "preexisting";
                  return (
                    <article key={run.id} className="rounded-xl border border-[#232C3D] bg-[#0D1118] p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                                PATCH_STATUS_STYLE[run.status] ?? "border-slate-500/40 bg-slate-500/15 text-slate-300"
                              }`}
                            >
                              {run.status}
                            </span>
                            <span className="font-mono text-[10px] text-slate-500">
                              run #{run.id} · {run.provider}/{run.model} · {run.tokens?.totalTokens ?? 0} tok
                            </span>
                            {run.gate && (
                              <span
                                className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                                  gateOk
                                    ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                                    : "border-red-500/35 bg-red-500/10 text-red-200"
                                }`}
                              >
                                gate {run.gate.status}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 text-xs font-medium text-slate-200">
                            {finding ? finding.title : `Hallazgo #${run.findingId}`}
                          </div>
                          <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{run.summary}</p>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          {run.status === "proposed" && confirmingRunId !== run.id && (
                            <button
                              type="button"
                              onClick={() => setConfirmingRunId(run.id)}
                              disabled={busyRunId !== null}
                              className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-[#05140D] hover:bg-emerald-400 disabled:opacity-50"
                            >
                              Aplicar parche
                            </button>
                          )}
                          {run.status === "proposed" && confirmingRunId === run.id && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleApplyPatch(run)}
                                disabled={busyRunId === run.id}
                                className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-[#05140D] hover:bg-emerald-400 disabled:opacity-50"
                              >
                                {busyRunId === run.id ? "Aplicando..." : "Confirmar aplicar"}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmingRunId(null)}
                                disabled={busyRunId === run.id}
                                className="rounded-lg border border-[#2A3447] px-3 py-1.5 text-xs text-slate-300 hover:border-slate-500"
                              >
                                Cancelar
                              </button>
                            </>
                          )}
                          {run.status === "applied" && (
                            <button
                              type="button"
                              onClick={() => void handleRollbackPatch(run)}
                              disabled={busyRunId === run.id}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              {busyRunId === run.id ? "Revirtiendo..." : "Revertir"}
                            </button>
                          )}
                        </div>
                      </div>
                      {run.patches.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-1.5 font-mono text-[10px] text-slate-400">
                          {run.patches.map((patch, index) => (
                            <span key={index} className="rounded border border-[#263044] bg-black/20 px-2 py-0.5">
                              <FileCode2 className="mr-1 inline h-3 w-3" />
                              {patch.filePath} · +{patch.linesAdded}/-{patch.linesRemoved}
                            </span>
                          ))}
                        </div>
                      )}
                      {run.diff && (
                        <pre className="mt-3 max-h-64 overflow-auto rounded-lg border border-[#1E2838] bg-[#070A0F] p-3 font-mono text-[11px] leading-relaxed text-slate-300">
                          {run.diff}
                        </pre>
                      )}
                    </article>
                  );
                })
              )}
            </div>
          </div>
        </section>

        {/* Alcance + guardrails */}
        <aside className="space-y-4 lg:col-span-4">
          <section className="rounded-xl border border-[#1F2533] bg-[#11151D] p-4">
            <h3 className="text-sm font-semibold text-slate-100">Alcance del escaneo</h3>
            <p className="mt-0.5 text-[11px] text-slate-500">Elegí qué módulos correr en este proyecto local.</p>
            <div className="mt-3 space-y-2">
              {MODULES.map((module) => (
                <label
                  key={module.id}
                  className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-transparent px-2 py-1.5 hover:border-[#243044] hover:bg-white/[0.02]"
                >
                  <input
                    type="checkbox"
                    checked={moduleSelection[module.id]}
                    onChange={(event) =>
                      setModuleSelection((current) => ({ ...current, [module.id]: event.target.checked }))
                    }
                    className="mt-0.5 h-3.5 w-3.5 accent-emerald-500"
                  />
                  <span className="min-w-0">
                    <span className="block text-xs font-medium text-slate-200">{module.label}</span>
                    <span className="block text-[10px] text-slate-500">{module.detail}</span>
                  </span>
                </label>
              ))}
              {EXCLUDED_MODULES.map((module) => (
                <div key={module.label} className="flex items-start gap-2.5 px-2 py-1.5 opacity-55">
                  <span className="mt-0.5 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border border-[#334155]" />
                  <span className="min-w-0">
                    <span className="block text-xs font-medium text-slate-400">{module.label}</span>
                    <span className="block text-[10px] text-slate-600">{module.detail}</span>
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-xl border border-[#1F2533] bg-[#11151D] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-100">Motores locales</h3>
              <span className="font-mono text-[10px] text-slate-500">
                {latest?.summary?.engineCatalogVersion
                  ? `catálogo ${latest.summary.engineCatalogVersion}`
                  : "sin catálogo ejecutado"}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Versión exacta fijada; si falta el binario o no coincide, el motor no se ejecuta y se informa el motivo.
            </p>
            {engineSummaries.length === 0 ? (
              <p className="mt-3 rounded-lg border border-dashed border-[#263044] px-3 py-4 text-center text-[11px] text-slate-500">
                Sin motores ejecutados en el último escaneo. Marcá Dependencias o Motores locales y escaneá para ver su
                estado.
              </p>
            ) : (
              <ul className="mt-3 space-y-2">
                {engineSummaries.map((engine) => {
                  const statusLabel =
                    engine.status === "ok" ? "ok" : engine.status === "skipped" ? "saltado" : "falló";
                  const badgeClass =
                    engine.status === "ok"
                      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                      : engine.status === "failed"
                        ? "border-red-500/35 bg-red-500/10 text-red-200"
                        : "border-amber-500/35 bg-amber-500/10 text-amber-200";
                  return (
                    <li
                      key={engine.id}
                      className="rounded-lg border border-[#1B2433] bg-black/20 p-2.5 text-[11px]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="font-medium text-slate-200">{engine.label ?? engine.id}</span>
                        <span className={`rounded-full border px-1.5 py-0.5 font-mono text-[10px] ${badgeClass}`}>
                          {statusLabel}
                        </span>
                      </div>
                      <div className="mt-1 break-words font-mono text-[10px] text-slate-500">
                        {engine.id} · esperada {engine.expectedVersion}
                        {engine.detectedVersion ? ` · detectada ${engine.detectedVersion}` : ""}
                        {typeof engine.findings === "number" ? ` · ${engine.findings} hallazgo(s)` : ""}
                      </div>
                      {engine.reason && (
                        <p className="mt-1 break-words leading-relaxed text-slate-400">
                          {engine.reason}
                          {engine.reasonCode ? ` [${engine.reasonCode}]` : ""}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="rounded-xl border border-[#1F2533] bg-[#11151D] p-4">
            <h3 className="text-sm font-semibold text-slate-100">Guardrails activos</h3>
            <p className="mt-0.5 text-[11px] text-slate-500">No son opcionales.</p>
            <ul className="mt-3 space-y-2 text-[11px] leading-relaxed text-slate-300">
              <li className="flex gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                Solo loopback (127.0.0.1 / localhost / ::1).
              </li>
              <li className="flex gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                Confirmación explícita de autorización y datos de prueba.
              </li>
              <li className="flex gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                Payloads benignos versionados; el LLM no ejecuta nada.
              </li>
              <li className="flex gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                Tope de {maxRequests} requests y 15 s; stop si sube la tasa de 5xx.
              </li>
              <li className="flex gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                Motores locales sin shell ni autoactualización; dependencias solo con metadatos del lockfile.
              </li>
              <li className="flex gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                Cada hallazgo guarda request + respuesta + archivo:línea.
              </li>
            </ul>
            <div className="mt-4 rounded-lg border border-[#243248] bg-[#0B1018] p-3 text-[11px] leading-relaxed text-slate-400">
              <span className="font-medium text-slate-200">Próximo paso del flujo:</span> un parche propuesto entra al
              worktree del proyecto, compila con su `tsc` y recién se promueve si no rompe nada. El escáner nunca escribe
              en tu carpeta directamente.
            </div>
          </section>

          {latest?.summary?.blockedRequests && latest.summary.blockedRequests.length > 0 && (
            <section className="rounded-xl border border-amber-500/30 bg-amber-500/[0.05] p-4">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
                <AlertTriangle className="h-3.5 w-3.5" />
                Requests externos bloqueados ({latest.summary.blockedRequests.length})
              </h3>
              <ul className="mt-2 space-y-1 break-all font-mono text-[10px] text-amber-100/80">
                {latest.summary.blockedRequests.slice(0, 5).map((blocked, index) => (
                  <li key={index}>{blocked}</li>
                ))}
              </ul>
            </section>
          )}

          {overview.scans.length > 1 && (
            <section className="rounded-xl border border-[#1F2533] bg-[#11151D] p-4">
              <h3 className="text-xs font-semibold text-slate-200">Historial de escaneos</h3>
              <ul className="mt-2 space-y-1 text-[11px] text-slate-400">
                {overview.scans.slice(0, 5).map((scan: SecurityScanView) => (
                  <li key={scan.id} className="flex justify-between gap-2">
                    <span className="font-mono">#{scan.id} · {SCAN_STATUS_LABEL[scan.status] ?? scan.status}</span>
                    <span className="font-mono text-slate-500">{formatTime(scan.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
