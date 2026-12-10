"use client";

import React from "react";
import { Eye, Monitor, Smartphone } from "lucide-react";
import type { DiscoveryItem, FindingEvidence, FlowStep } from "@/db/schema";
import { findingEvidenceUrl } from "@/lib/discovery/evidence";

const VIEWPORTS = [
  { key: "desktop" as const, label: "Desktop", size: "1280×720", icon: Monitor },
  { key: "mobile" as const, label: "Mobile", size: "375×812", icon: Smartphone },
];

const STATUS_TONE: Record<string, string> = {
  OK: "text-emerald-300",
  ADVERTENCIA: "text-amber-300",
  FALLIDO: "text-red-300",
  absent: "text-emerald-300",
  OMITIDO: "text-slate-400",
};

interface FindingShot {
  stepId: string;
  viewport: "desktop" | "mobile";
  label: string;
  selector: string;
  offender: string | null;
  beforeStatus: string;
  afterStatus: string | null;
  afterUrl: string | null;
  resolved: boolean;
}

/**
 * One card per finding, grouped by viewport, with the real crop of the element
 * it is about. A repaired finding shows the before/after pair; one that was
 * never repaired shows only the frame the run measured, and says so.
 */
export function FindingEvidenceGallery({
  flowId,
  steps,
  items,
  evidence,
  title = "Evidencia por hallazgo",
}: {
  flowId: number;
  steps: FlowStep[];
  items: DiscoveryItem[];
  evidence: FindingEvidence[];
  title?: string;
}) {
  const byId = new Map<string, FlowStep>();
  for (const step of steps) {
    byId.set(`${step.id}:${step.measurement?.viewport ?? "desktop"}`, step);
    if (!byId.has(step.id)) byId.set(step.id, step);
  }

  const shots: FindingShot[] = [];
  const seen = new Set<string>();
  const push = (shot: FindingShot) => {
    const key = `${shot.stepId}:${shot.viewport}`;
    if (seen.has(key)) return;
    seen.add(key);
    shots.push(shot);
  };

  // The discovery report is the authority on which probes found something in
  // each viewport; the merged steps only keep one row per probe id.
  for (const item of items) {
    if (item.finding !== true && !(item.finding === undefined && item.offenderSelector)) continue;
    if (!item.stepId) continue;
    const repaired = evidence.find(
      (entry) => entry.stepId === item.stepId && entry.viewport === item.viewport
    );
    const step = byId.get(`${item.stepId}:${item.viewport}`) ?? byId.get(item.stepId);
    push({
      stepId: item.stepId,
      viewport: item.viewport,
      label: step?.label ?? item.selector,
      selector: item.selector,
      offender: item.offenderSelector ?? null,
      beforeStatus: repaired?.beforeStatus ?? step?.status ?? "ADVERTENCIA",
      afterStatus: repaired?.afterStatus ?? null,
      afterUrl: repaired?.afterUrl ?? null,
      resolved: repaired?.resolved ?? false,
    });
  }

  // Repair targets come next: a patch that worked removes the finding from the
  // new run, and the pair is exactly what proves it. Dropping those cards would
  // hide the changes that were resolved.
  for (const entry of evidence) {
    const step = byId.get(`${entry.stepId}:${entry.viewport}`) ?? byId.get(entry.stepId);
    push({
      stepId: entry.stepId,
      viewport: entry.viewport,
      label: step?.label ?? entry.label,
      selector: step?.selector ?? entry.selector,
      offender: step?.measurement?.offenderSelector ?? null,
      beforeStatus: entry.beforeStatus,
      afterStatus: entry.afterStatus,
      afterUrl: entry.afterUrl,
      resolved: entry.resolved ?? false,
    });
  }

  // Flows stored before the report carried `stepId` still have their findings
  // in the steps; they get a card even if they have no frame yet.
  for (const step of steps) {
    if (step.origin !== "discovered") continue;
    if (step.status !== "ADVERTENCIA" && step.status !== "FALLIDO") continue;
    push({
      stepId: step.id,
      viewport: step.measurement?.viewport ?? "desktop",
      label: step.label,
      selector: step.selector,
      offender: step.measurement?.offenderSelector ?? null,
      beforeStatus: step.status,
      afterStatus: null,
      afterUrl: null,
      resolved: false,
    });
  }

  if (shots.length === 0) return null;

  return (
    <section className="rounded-xl border border-[#1E2534] bg-[#0B0E15] p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Eye className="h-4 w-4 text-indigo-300" />
          <h4 className="text-xs font-medium text-slate-100">{title}</h4>
          <span className="rounded bg-indigo-500/12 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300 tabular-nums">
            {shots.length}
          </span>
        </div>
        <span className="font-mono text-[10px] text-slate-500">
          recorte real del elemento · 0 tokens IA
        </span>
      </div>

      {VIEWPORTS.map(({ key, label, size, icon: Icon }) => {
        const group = shots.filter((shot) => shot.viewport === key);
        if (group.length === 0) return null;
        return (
          <div key={key} className="mb-4 last:mb-0">
            <div className="mb-2 flex items-center gap-2 text-[11px] text-slate-400">
              <Icon className="h-3.5 w-3.5 text-slate-500" />
              <span className="font-medium text-slate-300">{label}</span>
              <span className="font-mono text-[10px] text-slate-600">{size}</span>
              <span className="font-mono text-[10px] text-slate-600">· {group.length}</span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {group.map((shot) => (
                <FindingCard key={`${shot.stepId}:${shot.viewport}`} flowId={flowId} shot={shot} />
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}

function FindingCard({ flowId, shot }: { flowId: number; shot: FindingShot }) {
  const beforeUrl = findingEvidenceUrl(flowId, "before", shot.stepId, shot.viewport);
  return (
    <article className="rounded-lg border border-[#1C2434] bg-[#090C12] p-3">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="min-w-0 truncate text-[11px] font-medium text-slate-200" title={shot.label}>
          {shot.label}
        </p>
        <span className="shrink-0 font-mono text-[10px]">
          <span className={STATUS_TONE[shot.beforeStatus] ?? "text-slate-400"}>{shot.beforeStatus}</span>
          {shot.afterStatus && (
            <>
              <span className="text-slate-600"> → </span>
              <span className={shot.resolved ? "text-emerald-300" : STATUS_TONE[shot.afterStatus] ?? "text-slate-400"}>
                {shot.resolved ? "resuelto" : shot.afterStatus}
              </span>
            </>
          )}
        </span>
      </div>
      <p className="mb-2 truncate font-mono text-[10px] text-slate-500" title={shot.selector}>
        {shot.selector}
        {shot.offender && shot.offender !== shot.selector ? ` · tapado por ${shot.offender}` : ""}
      </p>

      {shot.afterUrl ? (
        <div className="grid grid-cols-2 gap-2">
          <ShotFrame url={beforeUrl} caption="antes" alt={`Antes: ${shot.label}`} />
          <ShotFrame url={shot.afterUrl} caption="después" alt={`Después: ${shot.label}`} />
        </div>
      ) : (
        <ShotFrame url={beforeUrl} caption="estado actual" alt={`Hallazgo: ${shot.label}`} />
      )}
    </article>
  );
}

function ShotFrame({ url, caption, alt }: { url: string; caption: string; alt: string }) {
  return (
    <figure className="min-w-0">
      <a href={url} target="_blank" rel="noreferrer" className="block">
        <span className="flex h-24 w-full items-center justify-center overflow-hidden rounded border border-[#232C3F] bg-black/40">
          <img
            src={url}
            alt={alt}
            className="h-full w-full object-contain"
            onError={(event) => {
              // No capture on disk: the frame disappears instead of showing a
              // broken icon that pretends there is evidence.
              const figure = event.currentTarget.closest("figure");
              if (figure instanceof HTMLElement) figure.style.display = "none";
            }}
          />
        </span>
      </a>
      <figcaption className="mt-1 truncate font-mono text-[9px] text-slate-500">{caption}</figcaption>
    </figure>
  );
}
