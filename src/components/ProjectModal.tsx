"use client";

import React, { useState } from "react";
import { FolderOpen, X } from "lucide-react";

interface ProjectModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (payload: {
    name: string;
    rootPath?: string;
    urls?: string[];
    baseUrl?: string;
    framework: string;
    sampleFileName: string;
    sampleRoute: string;
    sampleCode: string;
  }) => Promise<void>;
}

export function ProjectModal({ open, onClose, onCreate }: ProjectModalProps) {
  const [mode, setMode] = useState<"folder" | "url">("folder");
  const [urlsText, setUrlsText] = useState("");
  const [name, setName] = useState("");
  const [rootPath, setRootPath] = useState("");
  const [baseUrl, setBaseUrl] = useState("http://localhost:3000");
  const [framework, setFramework] = useState("Next.js · TypeScript");
  const [sampleFileName, setSampleFileName] = useState("src/app/page.tsx");
  const [sampleRoute, setSampleRoute] = useState("/");
  const [sampleCode, setSampleCode] = useState("");
  // The folder is the source of truth; a pasted snippet is only for projects
  // that cannot be read from disk, so it stays out of the way by default.
  const [manualMode, setManualMode] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const urls = urlsText
      .split("\n")
      .map((value) => value.trim())
      .filter(Boolean);
    if (!name.trim()) return;
    if (mode === "folder" && !rootPath.trim()) return;
    if (mode === "url" && urls.length === 0) return;
    setSubmitting(true);
    try {
      // An external URL project has no folder and no repair: it only audits.
      await onCreate(
        mode === "url"
          ? { name: name.trim(), urls, framework, sampleFileName: "", sampleRoute: "", sampleCode: "" }
          : {
              name: name.trim(),
              rootPath: rootPath.trim(),
              baseUrl: baseUrl.trim() || "http://localhost:3000",
              framework,
              sampleFileName: manualMode ? sampleFileName.trim() : "",
              sampleRoute: manualMode ? sampleRoute.trim() : "",
              sampleCode: manualMode ? sampleCode : "",
            }
      );
      setName("");
      setUrlsText("");
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
      <div className="w-full max-w-xl rounded-xl border border-[#263044] bg-[#121620] p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/25 bg-emerald-500/10 text-emerald-300">
              <FolderOpen className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-100">
                {mode === "url" ? "Auditar URL externa" : "Conectar carpeta de proyecto"}
              </h3>
              <p className="text-xs text-slate-400">
                {mode === "url"
                  ? "Solo audita: navegación, capturas, geometría y axe. Sin carpeta y sin reparación."
                  : "Capa 1 indexa selectores estables y genera flujos automáticamente (0 tokens IA)."}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Cerrar modal"
            className="rounded p-1 text-slate-400 hover:bg-white/5 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mb-4 grid grid-cols-2 gap-1 rounded-lg border border-[#263044] bg-[#0A0D14] p-1 text-xs">
          <button
            type="button"
            onClick={() => setMode("folder")}
            aria-pressed={mode === "folder"}
            className={`rounded-md px-3 py-1.5 transition ${
              mode === "folder" ? "bg-emerald-500 font-medium text-[#06140E]" : "text-slate-400 hover:text-slate-100"
            }`}
          >
            Carpeta local
          </button>
          <button
            type="button"
            onClick={() => setMode("url")}
            aria-pressed={mode === "url"}
            className={`rounded-md px-3 py-1.5 transition ${
              mode === "url" ? "bg-emerald-500 font-medium text-[#06140E]" : "text-slate-400 hover:text-slate-100"
            }`}
          >
            URL externa
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="project-name" className="mb-1 block text-slate-400">
                Nombre del proyecto
              </label>
              <input
                id="project-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej: Portal Clientes"
                className="w-full rounded-lg border border-[#263044] bg-[#0A0D14] px-3 py-2 text-slate-100 outline-none focus:border-emerald-500/60"
              />
            </div>
            <div>
              <label htmlFor="project-framework" className="mb-1 block text-slate-400">
                Framework
              </label>
              <select
                id="project-framework"
                value={framework}
                onChange={(e) => setFramework(e.target.value)}
                className="w-full rounded-lg border border-[#263044] bg-[#0A0D14] px-3 py-2 text-slate-100 outline-none focus:border-emerald-500/60"
              >
                <option>Next.js · TypeScript</option>
                <option>React · Vite</option>
                <option>Vue 3 · Vite</option>
                <option>Astro · TypeScript</option>
                <option>HTML / JavaScript</option>
              </select>
            </div>
          </div>

          {mode === "folder" && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="project-root-path" className="mb-1 block text-slate-400">
                Ruta local de la carpeta
              </label>
              <input
                id="project-root-path"
                required
                value={rootPath}
                onChange={(e) => setRootPath(e.target.value)}
                placeholder="C:\Users\seiji\proyectos\mi-app-web"
                className="w-full rounded-lg border border-[#263044] bg-[#0A0D14] px-3 py-2 font-mono text-slate-100 outline-none focus:border-emerald-500/60"
              />
              <p className="mt-1 text-[11px] leading-snug text-slate-500">
                Ruta absoluta. Se recorre en disco y se ignora node_modules, .git y carpetas de build.
              </p>
            </div>
            <div>
              <label htmlFor="project-base-url" className="mb-1 block text-slate-400">
                URL donde corre el proyecto
              </label>
              <input
                id="project-base-url"
                required
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="http://localhost:3200"
                className="w-full rounded-lg border border-[#263044] bg-[#0A0D14] px-3 py-2 font-mono text-slate-100 outline-none focus:border-emerald-500/60"
              />
              <p className="mt-1 text-[11px] leading-snug text-slate-500">
                Tiene que estar levantada para verificar en Chromium. Si no responde, se usa la heurística estática.
              </p>
            </div>
          </div>
          )}

          {mode === "url" && (
            <div>
              <label htmlFor="project-urls" className="mb-1 block text-slate-400">
                URLs a auditar (una por línea)
              </label>
              <textarea
                id="project-urls"
                rows={3}
                spellCheck={false}
                value={urlsText}
                onChange={(e) => setUrlsText(e.target.value)}
                placeholder="http://127.0.0.1:8790/?t=<token>"
                className="w-full rounded-lg border border-[#263044] bg-[#0A0D14] p-3 font-mono text-[11px] leading-relaxed text-slate-100 outline-none focus:border-emerald-500/60"
              />
              <p className="mt-1 text-[11px] leading-snug text-slate-500">
                Se usan tal cual, con su query string: un token en <code>?t=...</code> sobrevive el viaje. No se
                hace clic en nada ni se repara código.
              </p>
            </div>
          )}

          {mode === "folder" && (
          <div className="rounded-lg border border-[#263044] bg-[#0A0D14] p-3">
            <label className="flex items-start gap-2 text-slate-300">
              <input
                type="checkbox"
                checked={manualMode}
                onChange={(e) => setManualMode(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Modo manual: pegar un archivo en vez de leer la carpeta
                <span className="mt-0.5 block text-[11px] text-slate-500">
                  Solo sirve si la carpeta no se puede leer. Con el modo manual no hay otros archivos, así que el flujo
                  se arma con un único archivo.
                </span>
              </span>
            </label>

            {manualMode && (
              <div className="mt-3 space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="project-sample-file" className="mb-1 block text-slate-400">
                      Archivo fuente inicial
                    </label>
                    <input
                      id="project-sample-file"
                      value={sampleFileName}
                      onChange={(e) => setSampleFileName(e.target.value)}
                      className="w-full rounded-lg border border-[#263044] bg-[#080A0E] px-3 py-2 font-mono text-slate-200 outline-none focus:border-emerald-500/60"
                    />
                  </div>
                  <div>
                    <label htmlFor="project-sample-route" className="mb-1 block text-slate-400">
                      Ruta principal
                    </label>
                    <input
                      id="project-sample-route"
                      value={sampleRoute}
                      onChange={(e) => setSampleRoute(e.target.value)}
                      className="w-full rounded-lg border border-[#263044] bg-[#080A0E] px-3 py-2 font-mono text-slate-200 outline-none focus:border-emerald-500/60"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="project-sample-code" className="mb-1 block text-slate-400">
                    Código fuente de entrada (se extraen selectores y heurísticas en vivo)
                  </label>
                  <textarea
                    id="project-sample-code"
                    rows={7}
                    spellCheck={false}
                    value={sampleCode}
                    onChange={(e) => setSampleCode(e.target.value)}
                    className="w-full rounded-lg border border-[#263044] bg-[#080A0E] p-3 font-mono text-[11px] leading-relaxed text-slate-200 outline-none focus:border-emerald-500/60"
                  />
                </div>
              </div>
            )}
          </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-3.5 py-2 text-slate-400 hover:text-slate-100"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-emerald-500 px-4 py-2 font-medium text-[#06140E] transition hover:bg-emerald-400 disabled:opacity-50"
            >
              {submitting
                ? mode === "url"
                  ? "Auditando..."
                  : "Mapeando (0 tok)..."
                : mode === "url"
                  ? "Auditar URL (0 tokens)"
                  : "Conectar y mapear (0 tokens)"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
