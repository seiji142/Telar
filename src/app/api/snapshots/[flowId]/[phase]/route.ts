import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { db } from "@/db";
import { qaFlows } from "@/db/schema";
import {
  renderSnapshotPng,
  resolveSceneMeta,
  type SnapshotPhase,
} from "@/lib/snapshot-renderer";
import { findingFileName, findingsDirectory, screensDirectory, snapshotCandidates } from "@/lib/screens";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ flowId: string; phase: string }> }
) {
  try {
    const { flowId: rawId, phase: rawPhase } = await context.params;
    const flowId = Number(rawId);
    if (!Number.isInteger(flowId) || flowId <= 0) {
      return NextResponse.json({ error: "flowId inválido" }, { status: 400 });
    }

    const normalized = rawPhase.replace(/\.png$/i, "").toLowerCase();
    const phase: SnapshotPhase | null =
      normalized === "before" || normalized === "antes"
        ? "before"
        : normalized === "after" || normalized === "despues"
          ? "after"
          : null;

    if (!phase) {
      return NextResponse.json({ error: "Fase inválida (use before o after)" }, { status: 400 });
    }

    const [flow] = await db.select().from(qaFlows).where(eq(qaFlows.id, flowId));
    if (!flow) {
      return NextResponse.json({ error: "Flujo no encontrado" }, { status: 404 });
    }

    const url = new URL(request.url);
    const isDownload = url.searchParams.get("download") === "1";
    const viewport = url.searchParams.get("viewport") === "desktop" ? "desktop" : "mobile";
    const stepId = url.searchParams.get("step");

    // Per-finding evidence. There is no synthesized fallback here on purpose:
    // a drawing of an element nobody captured would be a lie dressed as proof.
    if (stepId) {
      const directory = findingsDirectory(flow.projectId);
      const candidates =
        phase === "before"
          ? [
              findingFileName(flow.code, stepId, viewport, "antes"),
              // A flow that was never repaired has no `antes`: the current
              // frame is what the finding looks like today.
              findingFileName(flow.code, stepId, viewport),
            ]
          : [findingFileName(flow.code, stepId, viewport, "despues")];
      for (const name of candidates) {
        try {
          const png = await readFile(path.join(directory, name));
          return new Response(new Uint8Array(png), {
            status: 200,
            headers: {
              "Content-Type": "image/png",
              "Content-Length": String(png.byteLength),
              "Cache-Control": "no-store",
            },
          });
        } catch {
          continue;
        }
      }
      return NextResponse.json(
        {
          error:
            phase === "after"
              ? "Todavía no hay captura posterior a una reparación para este hallazgo."
              : "No hay captura para este hallazgo.",
        },
        { status: 404 }
      );
    }

    const fileLabel = phase === "before" ? "inicio" : "fin";

    // A repair freezes its own pair under a capture id; the history asks for it
    // with `?repair=`. The live file stays as the fallback so old runs, plain
    // flows and a frame that failed to copy still render something.
    const captureId = url.searchParams.get("repair");

    // A real Playwright run leaves a capture on disk; the synthesized PNG is
    // only the fallback for flows that were never executed for real.
    let pngBuffer: Buffer | Uint8Array | null = null;
    for (const name of snapshotCandidates({ flowCode: flow.code, phase: fileLabel, viewport, captureId })) {
      try {
        pngBuffer = await readFile(path.join(screensDirectory(flow.projectId), name));
        break;
      } catch {
        pngBuffer = null;
      }
    }

    if (!pngBuffer) {
      const meta = resolveSceneMeta(flow.involvedFiles, flow.code, flow.route, flow.category);
      pngBuffer = await renderSnapshotPng(meta, phase, flow.code);
    }

    const headers: Record<string, string> = {
      "Content-Type": "image/png",
      "Content-Length": String(pngBuffer.byteLength),
      "Cache-Control": "no-store",
    };
    if (isDownload) {
      // The file that was actually served, not the live one: downloading a
      // frozen frame under the live name would mislabel the evidence.
      const served = snapshotCandidates({ flowCode: flow.code, phase: fileLabel, viewport, captureId })[0];
      headers["Content-Disposition"] = `attachment; filename="${served}"`;
    }

    return new Response(new Uint8Array(pngBuffer), { status: 200, headers });
  } catch (error) {
    console.error("GET /api/snapshots error:", error);
    return NextResponse.json({ error: "Error generando captura PNG" }, { status: 500 });
  }
}
