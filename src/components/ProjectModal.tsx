"use client";

import React, { useState } from "react";
import { FolderOpen, X } from "lucide-react";

interface ProjectModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (payload: {
    name: string;
    rootPath: string;
    baseUrl: string;
    framework: string;
    sampleFileName: string;
    sampleRoute: string;
    sampleCode: string;
  }) => Promise<void>;
}

const DEFAULT_SNIPPET = `"use client";
import { useState } from "react";

export default function RegistroPage() {
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");

  return (
    <form id="signup-form" aria-label="Registro de cuenta">
      <input data-testid="signup-email" name="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Correo de trabajo" />
      <input data-testid="signup-phone" name="phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Teléfono" />
      <button id="btn-signup" type="submit">Crear cuenta</button>
    </form>
  );
}`;

export function ProjectModal({ open, onClose, onCreate }: ProjectModalProps) {
  const [name, setName] = useState("");
  const [rootPath, setRootPath] = useState("~/proyectos/mi-app-web");
  const [baseUrl, setBaseUrl] = useState("http://localhost:3000");
  const [framework, setFramework] = useState("Next.js 15 · TypeScript");
  const [sampleFileName, setSampleFileName] = useState("src/app/registro/page.tsx");
  const [sampleRoute, setSampleRoute] = useState("/registro");
  const [sampleCode, setSampleCode] = useState(DEFAULT_SNIPPET);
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
    if (!name.trim() || !rootPath.trim()) return;
    setSubmitting(true);
    try {
      await onCreate({
        name: name.trim(),
        rootPath: rootPath.trim(),
        baseUrl: baseUrl.trim() || "http://localhost:3000",
        framework,
        sampleFileName: sampleFileName.trim() || "src/app/registro/page.tsx",
        sampleRoute: sampleRoute.trim() || "/registro",
        sampleCode,
      });
      setName("");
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
                Conectar carpeta de proyecto
              </h3>
              <p className="text-xs text-slate-400">
                Capa 1 indexa selectores estables y genera flujos automáticamente (0 tokens IA).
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

        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-slate-400">Nombre del proyecto</label>
              <input
                required
                value={name}
                onChange={(e) => {
                  const val = e.target.value;
                  setName(val);
                  const slug = val
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, "-")
                    .replace(/(^-|-$)/g, "");
                  if (slug) setRootPath(`~/proyectos/${slug}`);
                }}
                placeholder="Ej: Portal Clientes"
                className="w-full rounded-lg border border-[#263044] bg-[#0A0D14] px-3 py-2 text-slate-100 outline-none focus:border-emerald-500/60"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-400">Framework</label>
              <select
                value={framework}
                onChange={(e) => setFramework(e.target.value)}
                className="w-full rounded-lg border border-[#263044] bg-[#0A0D14] px-3 py-2 text-slate-100 outline-none focus:border-emerald-500/60"
              >
                <option>Next.js 15 · TypeScript</option>
                <option>React 19 · Vite</option>
                <option>Vue 3 · Vite</option>
                <option>Astro · TypeScript</option>
                <option>HTML / JS Vanilla</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-slate-400">Ruta local de la carpeta</label>
              <input
                required
                value={rootPath}
                onChange={(e) => setRootPath(e.target.value)}
                className="w-full rounded-lg border border-[#263044] bg-[#0A0D14] px-3 py-2 font-mono text-slate-100 outline-none focus:border-emerald-500/60"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-400">URL local (chrome-headless-shell)</label>
              <input
                required
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                className="w-full rounded-lg border border-[#263044] bg-[#0A0D14] px-3 py-2 font-mono text-slate-100 outline-none focus:border-emerald-500/60"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-slate-400">Archivo fuente inicial</label>
              <input
                value={sampleFileName}
                onChange={(e) => setSampleFileName(e.target.value)}
                className="w-full rounded-lg border border-[#263044] bg-[#0A0D14] px-3 py-2 font-mono text-slate-200 outline-none focus:border-emerald-500/60"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-400">Ruta principal</label>
              <input
                value={sampleRoute}
                onChange={(e) => setSampleRoute(e.target.value)}
                className="w-full rounded-lg border border-[#263044] bg-[#0A0D14] px-3 py-2 font-mono text-slate-200 outline-none focus:border-emerald-500/60"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-slate-400">
              Código fuente de entrada (se extraen selectores y heurísticas en vivo)
            </label>
            <textarea
              rows={7}
              spellCheck={false}
              value={sampleCode}
              onChange={(e) => setSampleCode(e.target.value)}
              className="w-full rounded-lg border border-[#263044] bg-[#080A0E] p-3 font-mono text-[11px] leading-relaxed text-slate-200 outline-none focus:border-emerald-500/60"
            />
          </div>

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
              {submitting ? "Mapeando (0 tok)..." : "Conectar y mapear (0 tokens)"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
