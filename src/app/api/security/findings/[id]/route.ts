import { NextResponse } from "next/server";
import { z } from "zod";
import { isCrossSiteRequest } from "@/lib/security/scope";
import { updateFindingStatus } from "@/lib/security/service";

export const dynamic = "force-dynamic";

const actionSchema = z.object({
  action: z.enum(["dismiss", "restore"]),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    if (
      isCrossSiteRequest({
        requestUrl: request.url,
        origin: request.headers.get("origin"),
        secFetchSite: request.headers.get("sec-fetch-site"),
        host: request.headers.get("host"),
      })
    ) {
      return NextResponse.json({ error: "Origen no permitido." }, { status: 403 });
    }
    const { id } = await context.params;
    const findingId = Number(id);
    if (!Number.isInteger(findingId) || findingId <= 0) {
      return NextResponse.json({ error: "ID de hallazgo inválido." }, { status: 400 });
    }
    const parsed = actionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Acción inválida. Usá dismiss o restore." }, { status: 400 });
    }
    const result = await updateFindingStatus({ findingId, action: parsed.data.action });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ finding: result.finding });
  } catch (error) {
    console.error("PATCH /api/security/findings/[id] error:", error);
    return NextResponse.json({ error: "Error actualizando el hallazgo." }, { status: 500 });
  }
}
