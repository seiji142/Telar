"use client";

import React from "react";
import { ImageOff } from "lucide-react";
import type { FindingEvidence } from "@/db/schema";

/**
 * Before/after proof for each finding a repair aimed at. The pair is the point:
 * a number can say "the probe passes now", only the frames show the change.
 */
export function FindingEvidencePanel({ evidence }: { evidence: FindingEvidence[] }) {
  if (evidence.length === 0) return null;
  return (
    <div className="mt-3 space-y-3">
      <p className="font-mono text-[10px] uppercase tracking-wide text-slate-500">
        Evidencia visual por hallazgo ({evidence.length})
      </p>
      {evidence.map((item) => (
        <div
          key={`${item.stepId}:${item.viewport}`}
          className="rounded-lg border border-[#1E2534] bg-[#0B0E15] p-3"
        >
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-xs font-medium text-slate-200">{item.label}</p>
            <span className="font-mono text-[10px] text-slate-500">
              {item.viewport} · {item.beforeStatus} → {item.afterStatus}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <figure>
              <img
                src={item.beforeUrl}
                alt={`Antes: ${item.label}`}
                className="w-full rounded border border-[#232C3F] bg-black/40"
                onError={(event) => {
                  event.currentTarget.style.display = "none";
                }}
              />
              <figcaption className="mt-1 font-mono text-[10px] text-slate-500">
                antes · {item.selector}
              </figcaption>
            </figure>
            <figure>
              {item.afterUrl ? (
                <img
                  src={item.afterUrl}
                  alt={`Después: ${item.label}`}
                  className="w-full rounded border border-[#232C3F] bg-black/40"
                  onError={(event) => {
                    event.currentTarget.style.display = "none";
                  }}
                />
              ) : (
                <div className="flex h-24 items-center justify-center gap-2 rounded border border-dashed border-[#232C3F] text-[11px] text-slate-500">
                  <ImageOff className="h-3.5 w-3.5" />
                  sin captura posterior
                </div>
              )}
              <figcaption className="mt-1 font-mono text-[10px] text-slate-500">
                después · {item.selector}
              </figcaption>
            </figure>
          </div>
        </div>
      ))}
    </div>
  );
}
