import { NextResponse } from "next/server";
import { db } from "@/db";
import { qaFlows } from "@/db/schema";
import {
  renderSnapshotPng,
  resolveSceneMeta,
  type SnapshotPhase,
} from "@/lib/snapshot-renderer";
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

    const meta = resolveSceneMeta(flow.involvedFiles, flow.code, flow.route, flow.category);
    const pngBuffer = await renderSnapshotPng(meta, phase, flow.code);

    const url = new URL(request.url);
    const isDownload = url.searchParams.get("download") === "1";
    const fileLabel = phase === "before" ? "antes" : "despues";
    const fileName = `${flow.code.toLowerCase()}-${fileLabel}.png`;

    const headers: Record<string, string> = {
      "Content-Type": "image/png",
      "Content-Length": String(pngBuffer.byteLength),
      "Cache-Control": "public, max-age=300",
    };
    if (isDownload) {
      headers["Content-Disposition"] = `attachment; filename="${fileName}"`;
    }

    return new Response(new Uint8Array(pngBuffer), { status: 200, headers });
  } catch (error) {
    console.error("GET /api/snapshots error:", error);
    return NextResponse.json({ error: "Error generando captura PNG" }, { status: 500 });
  }
}
