"use client";

import React, { useState } from "react";
import {
  Camera,
  Columns2,
  Download,
  Maximize2,
  SlidersHorizontal,
  X,
} from "lucide-react";

interface ScreenshotCompareProps {
  flowCode: string;
  beforeUrl: string;
  afterUrl: string | null;
  viewportLabel?: string;
  pixelDiffPercent?: number | null;
  changedPixels?: number | null;
  captionBefore?: string;
  captionAfter?: string;
  compact?: boolean;
  /**
   * What the pair means. The default is a repair ("antes" / "después"); the
   * run-level pair passes its own words because "después de la corrida" is not
   * "después de reparar" and the two pairs used to look like the same thing.
   */
  heading?: string;
  labelBefore?: string;
  labelAfter?: string;
}

export function ScreenshotCompare({
  flowCode,
  beforeUrl,
  afterUrl,
  viewportLabel,
  pixelDiffPercent,
  changedPixels,
  captionBefore,
  captionAfter,
  compact = false,
  heading,
  labelBefore = "antes",
  labelAfter = "después",
}: ScreenshotCompareProps) {
  const hasAfter = Boolean(afterUrl);
  const [mode, setMode] = useState<"side" | "slider">("side");
  const [split, setSplit] = useState(52);
  const [zoomImg, setZoomImg] = useState<{ url: string; title: string } | null>(null);

  const effectiveMode = hasAfter ? mode : "side";
  const filePrefix = flowCode.toLowerCase();
  const fileNameBefore = `${filePrefix}-${labelBefore}.png`;
  const fileNameAfter = `${filePrefix}-${labelAfter}.png`;
  // `beforeUrl` may already carry `?viewport=`, so `?download=1` would be a
  // second question mark and the download flag would be ignored.
  const withDownload = (url: string) => `${url}${url.includes("?") ? "&" : "?"}download=1`;

  return (
    <div className="rounded-xl border border-[#1E2534] bg-[#0B0E15] overflow-hidden">
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1A2130] bg-[#10141E] px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Camera className="h-3.5 w-3.5 text-emerald-400" />
          <span className="font-medium text-slate-200">
            {heading ?? `Capturas PNG ${hasAfter ? "antes y después" : "del issue"}`}
          </span>
          {viewportLabel && (
            <span className="font-mono text-[10px] text-slate-500">{viewportLabel}</span>
          )}
          {hasAfter && typeof pixelDiffPercent === "number" && (
            <span className="rounded bg-emerald-500/12 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300 tabular-nums">
              diff real: {pixelDiffPercent}% diff
              {changedPixels ? ` (${changedPixels.toLocaleString("es-ES")} px)` : ""}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {hasAfter && (
            <div className="inline-flex rounded-md border border-[#232C3F] bg-[#0B0E15] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setMode("side")}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 transition ${
                  effectiveMode === "side"
                    ? "bg-[#1C2436] text-slate-100"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <Columns2 className="h-3 w-3" />
                Lado a lado
              </button>
              <button
                type="button"
                onClick={() => setMode("slider")}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 transition ${
                  effectiveMode === "slider"
                    ? "bg-[#1C2436] text-slate-100"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <SlidersHorizontal className="h-3 w-3" />
                Slider
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Body */}
      {effectiveMode === "slider" && afterUrl ? (
        <div className="p-4 space-y-3">
          <div className="relative mx-auto max-w-[740px] select-none overflow-hidden rounded-lg border border-[#232B3D] bg-[#080B10]">
            {/* Base (DESPUÉS) */}
            <img
              src={afterUrl}
              alt={`${flowCode}: ${labelAfter}`}
              className="block w-full h-auto"
              draggable={false}
            />
            {/* Clipped overlay (ANTES) */}
            <div
              className="absolute inset-0 overflow-hidden"
              style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
            >
              <img
                src={beforeUrl}
                alt={`${flowCode}: ${labelBefore}`}
                className="block w-full h-auto"
                draggable={false}
              />
            </div>
            {/* Divider line */}
            <div
              className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.8)]"
              style={{ left: `${split}%` }}
            >
              <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-full border border-emerald-300 bg-[#0A1412] text-[10px] font-bold text-emerald-300 shadow-lg">
                ↔
              </div>
            </div>
            {/* Labels */}
            <span className="pointer-events-none absolute left-2.5 bottom-2.5 rounded bg-black/75 px-2 py-0.5 font-mono text-[10px] text-red-200 border border-red-500/30">
              {labelBefore.toUpperCase()} (.png)
            </span>
            <span className="pointer-events-none absolute right-2.5 bottom-2.5 rounded bg-black/75 px-2 py-0.5 font-mono text-[10px] text-emerald-200 border border-emerald-500/30">
              {labelAfter.toUpperCase()} (.png)
            </span>
          </div>

          <div className="mx-auto flex max-w-[740px] items-center gap-3">
            <span className="font-mono text-[10px] text-slate-400 capitalize">{labelBefore}</span>
            <input
              type="range"
              min={0}
              max={100}
              value={split}
              onChange={(e) => setSplit(Number(e.target.value))}
              aria-label={`Deslizador comparativo ${labelBefore} y ${labelAfter}`}
              className="flex-1 accent-emerald-400 cursor-ew-resize"
            />
            <span className="font-mono text-[10px] text-emerald-300 capitalize">{labelAfter}</span>
            <div className="flex items-center gap-2 pl-2 border-l border-[#222A3A]">
              <a
                href={withDownload(beforeUrl)}
                download={fileNameBefore}
                className="inline-flex items-center gap-1 font-mono text-[10px] text-slate-400 hover:text-slate-100"
              >
                <Download className="h-3 w-3" />
                {labelBefore}.png
              </a>
              <a
                href={withDownload(afterUrl ?? "")}
                download={fileNameAfter}
                className="inline-flex items-center gap-1 font-mono text-[10px] text-emerald-300 hover:text-emerald-200"
              >
                <Download className="h-3 w-3" />
                {labelAfter}.png
              </a>
            </div>
          </div>
        </div>
      ) : (
        <div className={`grid grid-cols-1 gap-3.5 ${compact ? "p-3.5" : "p-4"} md:grid-cols-2`}>
          {/* BEFORE .PNG */}
          <div className="flex flex-col rounded-lg border border-[#22293B] bg-[#080B10] overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#1A2130] px-3 py-1.5 font-mono text-[10px]">
              <span className="text-slate-300">
                1. {fileNameBefore}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setZoomImg({ url: beforeUrl, title: fileNameBefore })}
                  aria-label={`Ampliar captura ${labelBefore}`}
                  className="text-slate-400 hover:text-slate-100"
                >
                  <Maximize2 className="h-3 w-3" />
                </button>
                <a
                  href={withDownload(beforeUrl)}
                  download={fileNameBefore}
                  className="inline-flex items-center gap-1 text-slate-400 hover:text-emerald-300"
                >
                  <Download className="h-3 w-3" />
                  PNG
                </a>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setZoomImg({ url: beforeUrl, title: fileNameBefore })}
              className="group relative block w-full overflow-hidden bg-[#0A0D14] text-left"
            >
              <img
                src={beforeUrl}
                alt={`Captura de ${flowCode} (${labelBefore})`}
                className="w-full h-auto max-h-[260px] object-contain mx-auto transition group-hover:opacity-95"
              />
            </button>
            {captionBefore && (
              <p className="border-t border-[#171E2C] px-3 py-2 text-[11px] leading-snug text-slate-400">
                {captionBefore}
              </p>
            )}
          </div>

          {/* AFTER .PNG */}
          <div className="flex flex-col rounded-lg border border-[#22293B] bg-[#080B10] overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#1A2130] px-3 py-1.5 font-mono text-[10px]">
              <span className={hasAfter ? "text-emerald-300" : "text-slate-500"}>
                2. {fileNameAfter}
              </span>
              {afterUrl ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setZoomImg({ url: afterUrl, title: fileNameAfter })}
                    aria-label={`Ampliar captura ${labelAfter}`}
                    className="text-slate-400 hover:text-slate-100"
                  >
                    <Maximize2 className="h-3 w-3" />
                  </button>
                  <a
                    href={withDownload(afterUrl)}
                    download={fileNameAfter}
                    className="inline-flex items-center gap-1 text-emerald-300 hover:text-emerald-200"
                  >
                    <Download className="h-3 w-3" />
                    PNG
                  </a>
                </div>
              ) : (
                <span className="text-slate-600">pendiente</span>
              )}
            </div>

            {afterUrl ? (
              <>
                <button
                  type="button"
                  onClick={() => setZoomImg({ url: afterUrl, title: fileNameAfter })}
                  className="group relative block w-full overflow-hidden bg-[#0A0D14] text-left"
                >
                  <img
                    src={afterUrl}
                    alt={`Captura de ${flowCode} (${labelAfter})`}
                    className="w-full h-auto max-h-[260px] object-contain mx-auto transition group-hover:opacity-95"
                  />
                </button>
                {captionAfter && (
                  <p className="border-t border-[#171E2C] px-3 py-2 text-[11px] leading-snug text-emerald-200/80">
                    {captionAfter}
                  </p>
                )}
              </>
            ) : (
              <div className="flex flex-1 min-h-[190px] flex-col items-center justify-center px-6 py-8 text-center">
                <Camera className="mb-2 h-6 w-6 text-slate-600" />
                <p className="text-xs font-medium text-slate-400">
                  Sin segunda captura
                </p>
                <p className="mt-1 max-w-[230px] text-[11px] text-slate-500 leading-relaxed">
                  Se genera al volver a ejecutar el flujo y guardar la corrida:{" "}
                  <code className="font-mono text-slate-400">{fileNameAfter}</code>{" "}
                  (0 tokens IA).
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Lightbox Zoom */}
      {zoomImg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-xs"
          onClick={() => setZoomImg(null)}
        >
          <div
            className="max-w-4xl w-full rounded-xl border border-[#2C374F] bg-[#0D1119] overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#1E2638] px-4 py-2.5">
              <span className="font-mono text-xs text-slate-200">{zoomImg.title}</span>
              <div className="flex items-center gap-3">
                <a
                  href={withDownload(zoomImg.url)}
                  download={zoomImg.title}
                  className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2.5 py-1 font-mono text-[11px] text-emerald-300 hover:bg-emerald-500/25"
                >
                  <Download className="h-3 w-3" />
                  Descargar .png
                </a>
                <button
                  type="button"
                  onClick={() => setZoomImg(null)}
                  className="rounded p-1 text-slate-400 hover:bg-white/5 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="bg-[#07090E] p-4 flex justify-center">
              <img src={zoomImg.url} alt={zoomImg.title} className="max-h-[75vh] w-auto rounded" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
