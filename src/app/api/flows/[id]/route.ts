import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { projectFiles, projects, qaFlows } from "@/db/schema";
import { verifyFlow } from "@/lib/flow-verifier";
import { isFixtureProject } from "@/lib/mapper-engine";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

const stepMeasurementSchema = z.object({
  viewport: z.enum(["desktop", "mobile"]),
  overflowPx: z.number().int(),
  offenderSelector: z.string().nullable(),
  offenderTag: z.string().nullable(),
  seriousAxe: z.number().int(),
  tapTargetViolations: z.number().int(),
  axeSkipped: z.boolean().optional(),
});

const stepSchema = z.object({
  id: z.string().min(1),
  order: z.number().int().min(1),
  action: z.enum([
    "goto",
    "fill",
    "click",
    "select",
    "hover",
    "scroll",
    "press",
    "assert_text",
    "assert_network",
    "assert_visual",
    "discover",
  ]),
  selector: z.string().min(1),
  selectorStrategy: z.enum(["data-testid", "id", "name", "aria-label", "role", "url", "css"]).default("data-testid"),
  label: z.string().min(1),
  value: z.string().default(""),
  fieldType: z.string().optional(),
  heuristicRule: z.string().optional(),
  expected: z.string().optional(),
  status: z.enum(["OK", "ADVERTENCIA", "FALLIDO", "OMITIDO"]).default("OK"),
  durationMs: z.number().int().min(1).default(120),
  errorMsg: z.string().optional(),
  measurement: stepMeasurementSchema.optional(),
  origin: z.enum(["discovered", "declared"]).optional(),
  probe: z
    .object({
      kind: z.enum(["hover", "scroll", "click", "tab"]),
      source: z.enum([
        "css-hover",
        "source-hover",
        "scroll-container",
        "disclosure",
        "document-scroll",
        "residual-button",
      ]),
    })
    .optional(),
  skipReason: z.enum(["touch", "absent", "not-safe", "budget"]).optional(),
  probeEffect: z.enum(["changed", "none"]).optional(),
  matchNote: z.string().optional(),
});

const patchFlowSchema = z.object({
  name: z.string().trim().min(2).max(140).optional(),
  route: z.string().trim().min(1).max(140).optional(),
  category: z.enum(["happy_path", "validation", "navigation", "visual", "custom"]).optional(),
  businessRule: z.string().max(1000).optional(),
  steps: z.array(stepSchema).min(1).optional(),
  involvedFiles: z.array(z.string()).optional(),
  rerun: z.boolean().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const flowId = Number(id);
    if (!Number.isInteger(flowId) || flowId <= 0) {
      return NextResponse.json({ error: "ID de flujo inválido." }, { status: 400 });
    }

    const [existing] = await db.select().from(qaFlows).where(eq(qaFlows.id, flowId));
    if (!existing) {
      return NextResponse.json({ error: "Flujo no encontrado." }, { status: 404 });
    }

    const raw = await request.json();
    const parsed = patchFlowSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Payload inválido al actualizar flujo.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const normalizedSteps = data.steps
      ? data.steps.map((s, idx) => ({ ...s, order: idx + 1 }))
      : existing.steps;

    const merged = {
      ...existing,
      name: data.name ?? existing.name,
      route: data.route ?? existing.route,
      category: data.category ?? existing.category,
      businessRule: data.businessRule ?? existing.businessRule,
      steps: normalizedSteps,
      involvedFiles: data.involvedFiles ?? existing.involvedFiles,
      humanEdited: true,
    };

    let nextStatus = existing.status;
    let nextDiagnostics = existing.diagnostics;
    let nextSteps = normalizedSteps;
    let nextDuration = existing.durationMs;
    let nextEstimate = existing.estimatedRepairTokens;

    if (data.rerun) {
      const files = await db
        .select()
        .from(projectFiles)
        .where(eq(projectFiles.projectId, existing.projectId));
      const [project] = await db.select().from(projects).where(eq(projects.id, existing.projectId));
      if (!project) {
        return NextResponse.json({ error: "Proyecto no encontrado." }, { status: 404 });
      }

      // "Guardar y verificar" has to mean the same thing as "Probar": a real
      // run in Chromium. The deterministic evaluator fabricates an OK for any
      // flow it has no rule for, which is worse than no answer.
      const result = await verifyFlow({
        flow: merged,
        files,
        projectId: existing.projectId,
        baseUrl: project.baseUrl,
        useFixtureRules: isFixtureProject(project.slug),
      });

      nextStatus = result.status;
      nextDiagnostics = result.fallbackReason
        ? {
            ...result.diagnostics,
            summary: `Sin ejecución real: ${result.fallbackReason} ${result.diagnostics.summary}`,
            heuristicNotes: `Heurística estática · ${result.fallbackReason}`,
          }
        : result.diagnostics;
      nextSteps = result.steps;
      nextDuration = result.durationMs;
      nextEstimate = result.estimatedRepairTokens;
    }

    const [updated] = await db
      .update(qaFlows)
      .set({
        name: merged.name,
        route: merged.route,
        category: merged.category,
        businessRule: merged.businessRule,
        steps: nextSteps,
        involvedFiles: merged.involvedFiles,
        status: nextStatus,
        diagnostics: nextDiagnostics,
        durationMs: nextDuration,
        estimatedRepairTokens: nextEstimate,
        humanEdited: true,
        updatedAt: new Date(),
      })
      .where(eq(qaFlows.id, flowId))
      .returning();

    return NextResponse.json({ flow: updated, tokensUsed: 0 });
  } catch (error) {
    console.error("PATCH /api/flows/[id] error:", error);
    return NextResponse.json({ error: "No se pudo guardar el flujo." }, { status: 500 });
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const flowId = Number(id);
    if (!Number.isInteger(flowId) || flowId <= 0) {
      return NextResponse.json({ error: "ID de flujo inválido." }, { status: 400 });
    }
    const [deleted] = await db.delete(qaFlows).where(eq(qaFlows.id, flowId)).returning();
    if (!deleted) {
      return NextResponse.json({ error: "Flujo no encontrado." }, { status: 404 });
    }
    return NextResponse.json({ deletedId: deleted.id });
  } catch (error) {
    console.error("DELETE /api/flows/[id] error:", error);
    return NextResponse.json({ error: "Error al eliminar el flujo." }, { status: 500 });
  }
}
