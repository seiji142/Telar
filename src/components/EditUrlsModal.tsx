"use client";

import React, { useEffect, useState } from "react";
import { Pencil, X } from "lucide-react";

interface EditUrlsModalProps {
  open: boolean;
  projectName: string;
  initialUrls: string;
  onClose: () => void;
  onSave: (urls: string[]) => Promise<void>;
}

export function EditUrlsModal({
  open,
  projectName,
  initialUrls,
  onClose,
  onSave,
}: EditUrlsModalProps) {
  const [urlsText, setUrlsText] = useState(initialUrls);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const urls = urlsText
      .split("\n")
      .map((value) => value.trim())
      .filter(Boolean);
    if (urls.length === 0) return;
    setSubmitting(true);
    try {
      await onSave(urls);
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
              <Pencil className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-100">Editar URLs externas</h3>
              <p className="text-xs text-slate-400">
                {projectName} · se re-auditan los flujos EXT existentes sin recrear el proyecto.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar edición de URLs"
            className="rounded p-1 text-slate-400 hover:bg-white/5 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          <div>
            <label htmlFor="edit-project-urls" className="mb-1 block text-slate-400">
              URLs a auditar (una por línea)
            </label>
            <textarea
              id="edit-project-urls"
              rows={5}
              spellCheck={false}
              value={urlsText}
              onChange={(event) => setUrlsText(event.target.value)}
              placeholder="http://127.0.0.1:8790/?t=<token>"
              className="w-full rounded-lg border border-[#263044] bg-[#0A0D14] p-3 font-mono text-[11px] leading-relaxed text-slate-100 outline-none focus:border-emerald-500/60"
            />
            <p className="mt-1 text-[11px] leading-snug text-slate-500">
              Se usan tal cual, con su query string. El origen base se ajusta al de la primera URL y cada
              flujo se verifica contra el origen de la suya. Después de guardar podés usar Mapear para
              re-verificar con probes sin click.
            </p>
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
              {submitting ? "Re-auditando..." : "Guardar y re-auditar (0 tokens)"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
