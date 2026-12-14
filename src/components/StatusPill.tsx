"use client";

import React from "react";
import { computeSimpleDiff } from "@/lib/diff";

export function TramaLogo({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect x="2" y="2" width="24" height="24" rx="6" fill="#10B981" fillOpacity="0.12" stroke="#10B981" strokeOpacity="0.45" strokeWidth="1.25" />
      <path d="M8 9.5H20" stroke="#10B981" strokeWidth="1.75" strokeLinecap="round" />
      <path d="M8 14H15.5" stroke="#EDF1F7" strokeWidth="1.75" strokeLinecap="round" />
      <path d="M8 18.5H18" stroke="#818CF8" strokeWidth="1.75" strokeLinecap="round" />
      <circle cx="19.5" cy="14" r="1.75" fill="#10B981" />
    </svg>
  );
}

export function StatusPill({
  status,
  compact = false,
}: {
  status: string;
  compact?: boolean;
}) {
  const s = status.toUpperCase();
  const styles =
    s === "OK" || s === "VERIFIED"
      ? "bg-emerald-500/12 text-emerald-300 border-emerald-500/25"
      : s === "ADVERTENCIA" || s === "PARTIAL"
        ? "bg-amber-500/12 text-amber-300 border-amber-500/25"
        : s === "REVERTED" || s === "OMITIDO" || s === "NO_CHANGES"
          ? "bg-slate-500/15 text-slate-300 border-slate-500/30"
          : "bg-red-500/12 text-red-300 border-red-500/25";

  const dot =
    s === "OK" || s === "VERIFIED"
      ? "bg-emerald-400"
      : s === "ADVERTENCIA" || s === "PARTIAL"
        ? "bg-amber-400"
        : s === "REVERTED" || s === "OMITIDO" || s === "NO_CHANGES"
          ? "bg-slate-400"
          : "bg-red-400";

  const label =
    s === "VERIFIED"
      ? "VERIFICADO"
      : s === "REVERTED"
        ? "REVERTIDO"
        : s === "PARTIAL"
          ? "PARCIAL"
          : s === "NO_CHANGES"
            ? "SIN CAMBIOS"
            : s;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border font-mono font-medium tracking-tight ${styles} ${
        compact ? "px-2 py-0.5 text-[10px]" : "px-2.5 py-0.5 text-[11px]"
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

/** Human wording for the gate's skip reasons; an unknown reason shows raw. */
const GATE_SKIP_REASONS: Record<string, string> = {
  "sin-tsconfig": "el proyecto no tiene tsconfig.json",
  "sin-typescript-instalado": "el proyecto no tiene TypeScript instalado",
};

/** Why a patch could not be tested in a worktree first. */
const ISOLATION_SKIP_REASONS: Record<string, string> = {
  "sin-git": "el proyecto no es un repo git, así que el parche se escribió directo",
  "worktree-fallo": "no se pudo preparar el worktree; el parche se escribió directo",
  "dependencias-fallaron": "el worktree no pudo instalar dependencias; el parche se escribió directo",
  "sin-compilador": "el proyecto no tiene tsconfig o TypeScript, así que no hubo veredicto",
};

export function UnifiedDiffViewer({
  filePath,
  beforeContent,
  afterContent,
  linesAdded,
  linesRemoved,
  explanation,
  gate,
  isolation,
  model,
}: {
  filePath: string;
  beforeContent: string;
  afterContent: string;
  linesAdded: number;
  linesRemoved: number;
  explanation?: string;
  /**
   * Model that produced this patch. It matters when the run escalated: the
   * panel must not attribute a fix to a model that never answered.
   */
  model?: string;
  /**
   * Compile gate verdict for this patch. `skipped` means the project could not
   * be compiled (no tsconfig, no local TypeScript); `preexisting` means it did
   * not compile before either, but this patch added no new error. Neither must
   * ever read as a pass.
   */
  gate?: { status: "ok" | "preexisting" | "skipped"; reason?: string; durationMs?: number };
  /**
   * Where the patch was tested before reaching the project. `none` means it was
   * written to the real folder first: saying it silently would imply a
   * guarantee the project cannot give without a repository.
   */
  isolation?: { kind: "worktree" | "none"; reason?: string };
}) {
  const diff = React.useMemo(
    () => computeSimpleDiff(beforeContent, afterContent),
    [beforeContent, afterContent]
  );

  // Show changed lines with +/- 3 context lines to keep view focused & scannable
  const changedIndexes = new Set<number>();
  diff.lines.forEach((line, idx) => {
    if (line.type !== "context") {
      for (let k = Math.max(0, idx - 3); k <= Math.min(diff.lines.length - 1, idx + 3); k++) {
        changedIndexes.add(k);
      }
    }
  });
  const visible =
    changedIndexes.size > 0
      ? diff.lines.filter((_, idx) => changedIndexes.has(idx))
      : diff.lines.slice(0, 20);

  return (
    <div className="overflow-hidden rounded-lg border border-[#222836] bg-[#080A0E]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2433] bg-[#10141D] px-3.5 py-2">
        <span className="font-mono text-xs text-slate-200">{filePath}</span>
        <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
          {model && (
            <span className="rounded bg-[#182030] px-1.5 py-0.5 text-[10px] text-slate-400">{model}</span>
          )}
          <span className="text-emerald-400">+{linesAdded}</span>
          <span className="text-red-400">-{linesRemoved}</span>
        </div>
      </div>
      {explanation && (
        <p className="border-b border-[#1A202E] bg-[#0D1017] px-3.5 py-2 text-xs text-slate-300 leading-relaxed">
          {explanation}
        </p>
      )}
      {gate && (
        <p className="flex items-center gap-1.5 border-b border-[#1A202E] bg-[#0D1017] px-3.5 py-1.5 font-mono text-[10px] tracking-tight">
          <span
            className={`h-1.5 w-1.5 rounded-full ${gate.status === "ok" ? "bg-emerald-400" : "bg-amber-400"}`}
          />
          {gate.status === "ok" ? (
            <span className="text-emerald-300">
              compilación OK{typeof gate.durationMs === "number" ? ` · ${(gate.durationMs / 1000).toFixed(1)}s` : ""}
            </span>
          ) : gate.status === "preexisting" ? (
            <span className="text-amber-300">
              no agrega errores de compilación · el proyecto ya no compilaba
            </span>
          ) : (
            <span className="text-amber-300">
              sin compilar: {GATE_SKIP_REASONS[gate.reason ?? ""] ?? gate.reason ?? "no verificable"}
            </span>
          )}
        </p>
      )}
      {isolation && (
        <p className="flex items-center gap-1.5 border-b border-[#1A202E] bg-[#0D1017] px-3.5 py-1.5 font-mono text-[10px] tracking-tight">
          <span
            className={`h-1.5 w-1.5 rounded-full ${isolation.kind === "worktree" ? "bg-emerald-400" : "bg-slate-500"}`}
          />
          {isolation.kind === "worktree" ? (
            <span className="text-emerald-300">probado en un worktree antes de tocar el proyecto</span>
          ) : (
            <span className="text-slate-400">
              sin aislamiento: {ISOLATION_SKIP_REASONS[isolation.reason ?? ""] ?? isolation.reason ?? "no verificable"}
            </span>
          )}
        </p>
      )}
      <div className="overflow-x-auto py-1 font-mono text-[12px] leading-[1.6]">
        {visible.map((line, i) => {
          const rowClass =
            line.type === "added"
              ? "bg-emerald-500/[0.11] text-emerald-200"
              : line.type === "removed"
                ? "bg-red-500/[0.11] text-red-200"
                : "text-slate-400";
          const marker = line.type === "added" ? "+" : line.type === "removed" ? "-" : " ";
          const markerColor =
            line.type === "added"
              ? "text-emerald-400"
              : line.type === "removed"
                ? "text-red-400"
                : "text-slate-600";
          return (
            <div key={i} className={`flex whitespace-pre px-3 ${rowClass}`}>
              <span className="w-8 shrink-0 select-none text-right pr-2 text-[10px] text-slate-600 tabular-nums">
                {line.oldLine ?? ""}
              </span>
              <span className="w-8 shrink-0 select-none text-right pr-3 text-[10px] text-slate-600 tabular-nums">
                {line.newLine ?? ""}
              </span>
              <span className={`w-4 shrink-0 select-none font-semibold ${markerColor}`}>
                {marker}
              </span>
              <span className="flex-1">{line.text}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
