"use client";

import React, { useState } from "react";
import {
  Check,
  Copy,
  Download,
  FileCode2,
  RotateCcw,
  Save,
  Search,
} from "lucide-react";
import { ScreenshotCompare } from "@/components/ScreenshotCompare";
import { StatusPill } from "@/components/StatusPill";
import type {
  ProjectFileRecord,
  ProjectRecord,
  QaFlowRecord,
} from "@/components/types";

interface ContractExplorerViewProps {
  project: ProjectRecord;
  files: ProjectFileRecord[];
  flows: QaFlowRecord[];
  contract: Record<string, unknown>;
  onSaveFile: (fileId: number, content: string, reset?: boolean) => Promise<void>;
}

export function ContractExplorerView({
  project,
  files,
  flows,
  contract,
  onSaveFile,
}: ContractExplorerViewProps) {
  const [subTab, setSubTab] = useState<"json" | "files" | "selectors" | "snapshots" | "telemetry">("json");
  const [copied, setCopied] = useState(false);
  const [selectedFileId, setSelectedFileId] = useState<number | null>(null);
  const [fileDraft, setFileDraft] = useState<{ fileKey: string; content: string } | null>(null);
  const [savingFile, setSavingFile] = useState(false);
  const [selectorSearch, setSelectorSearch] = useState("");

  const activeFile = files.find((f) => f.id === selectedFileId) ?? files[0] ?? null;

  // The editor draft is tagged with the file version it was typed against, so
  // switching files (or saving one) drops it without an effect.
  const fileKey = activeFile ? `${activeFile.id}:${activeFile.content}` : "";
  const codeDraft =
    fileDraft && fileDraft.fileKey === fileKey ? fileDraft.content : activeFile?.content ?? "";

  const jsonString = React.useMemo(() => JSON.stringify(contract, null, 2), [contract]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(jsonString);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownload = () => {
    const blob = new Blob([jsonString], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mapa-proyecto.${project.slug}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const allSelectors = files.flatMap((f) =>
    (f.extractedSelectors || []).map((sel) => ({ ...sel, filePath: f.filePath }))
  );

  const filteredSelectors = allSelectors.filter((s) => {
    const q = selectorSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      s.selector.toLowerCase().includes(q) ||
      s.filePath.toLowerCase().includes(q) ||
      s.route.toLowerCase().includes(q) ||
      s.strategy.toLowerCase().includes(q)
    );
  });

  const allConsole = flows.flatMap((fl) =>
    fl.diagnostics.consoleErrors.map((e) => ({ ...e, flowCode: fl.code }))
  );
  const allNet = flows.flatMap((fl) =>
    fl.diagnostics.networkEvents.map((e) => ({ ...e, flowCode: fl.code }))
  );

  const dirty = activeFile ? codeDraft !== activeFile.content : false;

  const handleSaveCode = async (reset = false) => {
    if (!activeFile) return;
    setSavingFile(true);
    try {
      await onSaveFile(activeFile.id, codeDraft, reset);
    } finally {
      setSavingFile(false);
    }
  };

  return (
    <div className="rounded-xl border border-[#1F2533] bg-[#11151D] overflow-hidden">
      {/* Sub-header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2432] px-5 py-3">
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: "json", label: "mapa-proyecto.json" },
              { id: "files", label: `Archivos fuente (${files.length})` },
              { id: "selectors", label: `Selectores (${allSelectors.length})` },
              { id: "snapshots", label: `Capturas PNG (${flows.length})` },
              { id: "telemetry", label: `Red y consola (${allConsole.length + allNet.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                subTab === t.id
                  ? "bg-[#1C2332] text-slate-100"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {subTab === "json" && (
          <div className="flex items-center gap-2">
            <button
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#263044] bg-[#161C28] px-3 py-1.5 text-xs text-slate-200 transition hover:border-slate-500"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copiado" : "Copiar"}
            </button>
            <button
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 px-3 py-1.5 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/25"
            >
              <Download className="h-3.5 w-3.5" />
              Exportar JSON
            </button>
          </div>
        )}
      </div>

      {/* Views */}
      {subTab === "json" && (
        <div className="p-4">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-slate-500">
            <span>
              Contrato vivo sincronizado · schema v2.1.0 (Desktop + Mobile + @axe-core + PNG) · tokensMapeo:{" "}
              <span className="text-emerald-400">0</span>
            </span>
            <span>{(jsonString.length / 1024).toFixed(1)} KB</span>
          </div>
          <pre className="max-h-[560px] overflow-auto rounded-lg border border-[#1B2230] bg-[#080A0E] p-4 font-mono text-[12px] leading-[1.6] text-slate-300">
            {jsonString}
          </pre>
        </div>
      )}

      {subTab === "files" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 min-h-[500px]">
          <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-[#1E2432] divide-y divide-[#181E2B]">
            {files.map((file) => {
              const active = activeFile?.id === file.id;
              return (
                <button
                  key={file.id}
                  onClick={() => setSelectedFileId(file.id)}
                  className={`w-full text-left px-4 py-3 transition ${
                    active ? "bg-[#171E2C] text-slate-100" : "text-slate-400 hover:bg-white/[0.02]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs truncate">
                      <FileCode2 className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                      {file.filePath}
                    </span>
                    {file.isPatched && (
                      <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9px] text-emerald-300">
                        parcheado
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex items-center gap-3 font-mono text-[10px] text-slate-500 tabular-nums">
                    <span>{file.route}</span>
                    <span>{file.lineCount} lín.</span>
                    <span>~{file.estimatedTokens} tok</span>
                    <span>{file.extractedSelectors.length} sel.</span>
                  </div>
                </button>
              );
            })}
          </div>
          <div className="lg:col-span-8 flex flex-col p-4 space-y-3">
            {activeFile && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-mono text-xs text-slate-200">
                    {activeFile.filePath}
                    <span className="ml-2 text-[11px] text-slate-500">
                      ({activeFile.lineCount} líneas · ~{activeFile.estimatedTokens} tok)
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {activeFile.isPatched && (
                      <button
                        onClick={() => handleSaveCode(true)}
                        disabled={savingFile}
                        className="inline-flex items-center gap-1 rounded-md border border-[#2A3346] px-2.5 py-1 text-[11px] text-slate-300 hover:border-amber-500/40 hover:text-amber-200 disabled:opacity-40"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Restaurar original
                      </button>
                    )}
                    <button
                      onClick={() => handleSaveCode(false)}
                      disabled={!dirty || savingFile}
                      className="inline-flex items-center gap-1 rounded-md bg-emerald-500 px-3 py-1 text-[11px] font-medium text-[#06140E] hover:bg-emerald-400 disabled:opacity-35"
                    >
                      <Save className="h-3 w-3" />
                      {savingFile ? "Guardando..." : "Guardar y re-indexar"}
                    </button>
                  </div>
                </div>
                <textarea
                  value={codeDraft}
                  onChange={(e) => setFileDraft({ fileKey, content: e.target.value })}
                  spellCheck={false}
                  rows={19}
                  className="w-full flex-1 rounded-lg border border-[#1E2534] bg-[#080A0E] p-4 font-mono text-[12px] leading-[1.6] text-slate-200 outline-none focus:border-emerald-500/50"
                />
                <p className="text-[11px] text-slate-500">
                  Tip: edita cualquier archivo fuente y pulsa <span className="text-slate-300">Mapear (0 tokens)</span> arriba para comprobar la detección determinista en vivo.
                </p>
              </>
            )}
          </div>
        </div>
      )}

      {subTab === "selectors" && (
        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-400">
              Cascada determinista: <code className="font-mono text-emerald-300">data-testid &gt; id &gt; name &gt; aria-label &gt; role</code>
            </p>
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
              <input
                value={selectorSearch}
                onChange={(e) => setSelectorSearch(e.target.value)}
                placeholder="Filtrar selector o archivo..."
                className="w-full rounded-lg border border-[#232C3F] bg-[#0B0E15] pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-600 outline-none focus:border-emerald-500/50"
              />
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-[#1E2432]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#1E2432] bg-[#0D1017] text-[11px] text-slate-500">
                <tr>
                  <th className="px-3.5 py-2.5 font-medium">Selector</th>
                  <th className="px-3.5 py-2.5 font-medium">Estrategia</th>
                  <th className="px-3.5 py-2.5 font-medium">Heurística</th>
                  <th className="px-3.5 py-2.5 font-medium">Archivo fuente</th>
                  <th className="px-3.5 py-2.5 font-medium text-right">Estabilidad</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#181E2B] font-mono text-[11px]">
                {filteredSelectors.map((sel, i) => (
                  <tr key={`${sel.filePath}-${sel.selector}-${i}`} className="hover:bg-white/[0.02]">
                    <td className="px-3.5 py-2.5 text-emerald-300">{sel.selector}</td>
                    <td className="px-3.5 py-2.5 text-slate-400">{sel.strategy}</td>
                    <td className="px-3.5 py-2.5 text-slate-300">
                      {sel.heuristicValue ? `"${sel.heuristicValue}"` : <span className="text-slate-600">{sel.element}</span>}
                    </td>
                    <td className="px-3.5 py-2.5 text-slate-400">
                      {sel.filePath}:{sel.line}
                    </td>
                    <td className="px-3.5 py-2.5 text-right text-slate-200 tabular-nums">
                      {sel.stability}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === "snapshots" && (
        <div className="p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <span>
              Evidencia visual <code className="font-mono text-emerald-300">.png</code> por flujo (0 tokens IA · Desktop 1280×720 y Mobile 375×812)
            </span>
            <span className="font-mono text-[11px] text-slate-500">
              {flows.filter((f) => f.diagnostics.visualEvidence?.hasAfterCapture).length} con antes/después completo
            </span>
          </div>
          <div className="space-y-4">
            {flows.map((fl) => (
              <div key={fl.id} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-mono text-slate-400">{fl.code}</span>
                    <span className="font-medium text-slate-100">{fl.name}</span>
                    <span className="font-mono text-[11px] text-slate-500">{fl.route}</span>
                  </div>
                  <StatusPill status={fl.status} compact />
                </div>
                <ScreenshotCompare
                  flowCode={fl.code}
                  beforeUrl={`/api/snapshots/${fl.id}/before.png`}
                  afterUrl={
                    fl.diagnostics.visualEvidence?.hasAfterCapture
                      ? `/api/snapshots/${fl.id}/after.png`
                      : null
                  }
                  viewportLabel={fl.diagnostics.visualEvidence?.dimensions}
                  pixelDiffPercent={fl.diagnostics.visualEvidence?.pixelDiffPercent ?? null}
                  changedPixels={fl.diagnostics.visualEvidence?.changedPixels ?? null}
                  captionBefore={fl.diagnostics.visualEvidence?.captionBefore}
                  captionAfter={fl.diagnostics.visualEvidence?.captionAfter}
                  compact
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === "telemetry" && (
        <div className="grid grid-cols-1 gap-4 p-5 md:grid-cols-2">
          <div className="space-y-2.5">
            <h4 className="text-xs font-medium text-slate-300">
              Eventos de consola / JS ({allConsole.length})
            </h4>
            {allConsole.length === 0 ? (
              <div className="rounded-lg border border-[#1E2432] bg-[#0B0E15] p-6 text-xs text-emerald-400/80">
                Cero errores de consola activos en este proyecto.
              </div>
            ) : (
              allConsole.map((ev, i) => (
                <div
                  key={i}
                  className="rounded-lg border border-[#1E2534] bg-[#0A0D13] p-3 font-mono text-[11px] space-y-1"
                >
                  <div className="flex items-center justify-between text-[10px] text-slate-500">
                    <span>{ev.flowCode}</span>
                    <span>
                      {ev.source}:{ev.line}
                    </span>
                  </div>
                  <p className={ev.level === "error" ? "text-red-300" : "text-amber-300"}>
                    {ev.message}
                  </p>
                </div>
              ))
            )}
          </div>
          <div className="space-y-2.5">
            <h4 className="text-xs font-medium text-slate-300">
              Solicitudes HTTP capturadas ({allNet.length})
            </h4>
            {allNet.map((n, i) => (
              <div
                key={i}
                className="flex items-center justify-between gap-2 rounded-lg border border-[#1E2534] bg-[#0A0D13] px-3.5 py-2.5 font-mono text-[11px]"
              >
                <div className="truncate text-slate-300">
                  <span className="mr-2 text-slate-600">{n.flowCode}</span>
                  <span className="text-slate-500">{n.method}</span> {n.url}
                </div>
                <span
                  className={`shrink-0 tabular-nums ${
                    n.status >= 400 ? "text-red-400" : "text-emerald-400"
                  }`}
                >
                  {n.status} · {n.durationMs}ms
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
