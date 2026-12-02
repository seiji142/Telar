import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { projectFiles, projects, qaFlows } from "@/db/schema";
import { evaluateFlowDeterministically } from "@/lib/mapper-engine";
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

const createFlowSchema = z.object({
  name: z.string().trim().min(2).max(120),
  category: z.enum(["happy_path", "validation", "navigation", "visual", "custom"]).default("custom"),
  route: z.string().trim().min(1).max(120),
  businessRule: z.string().max(600).default(""),
  involvedFiles: z.array(z.string()).default([]),
  steps: z.array(stepSchema).min(1),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = Number(id);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      return NextResponse.json({ error: "ID de proyecto inválido." }, { status: 400 });
    }

    const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
    if (!project) {
      return NextResponse.json({ error: "Proyecto no encontrado." }, { status: 404 });
    }

    const body = await request.json();
    const parsed = createFlowSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Datos del flujo inválidos.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const existing = await db.select().from(qaFlows).where(eq(qaFlows.projectId, projectId));
    const nextNum = existing.length + 1;
    const code = `FLW-${String(nextNum).padStart(2, "0")}`;

    const files = await db.select().from(projectFiles).where(eq(projectFiles.projectId, projectId));
    const normalizedSteps = parsed.data.steps.map((s, idx) => ({ ...s, order: idx + 1 }));

    const stub = {
      id: 0,
      projectId,
      code,
      name: parsed.data.name,
      category: parsed.data.category,
      route: parsed.data.route.startsWith("/") ? parsed.data.route : `/${parsed.data.route}`,
      status: "OK",
      humanEdited: true,
      businessRule: parsed.data.businessRule,
      durationMs: 360,
      steps: normalizedSteps,
      diagnostics: {
        summary: `Flujo personalizado creado por humano y ejecutado deterministamente (0 tokens IA).`,
        errorType: "none" as const,
        consoleErrors: [],
        networkEvents: [{ method: "GET", url: parsed.data.route, status: 200, durationMs: 58 }],
        domMutations: [],
        visualIssue: null,
      },
      involvedFiles: parsed.data.involvedFiles,
      estimatedRepairTokens: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const evalRes = evaluateFlowDeterministically(stub, files);
    const [created] = await db
      .insert(qaFlows)
      .values({
        projectId,
        code,
        name: stub.name,
        category: stub.category,
        route: stub.route,
        status: evalRes.status,
        humanEdited: true,
        businessRule: stub.businessRule,
        durationMs: evalRes.durationMs,
        steps: evalRes.steps,
        diagnostics: evalRes.diagnostics,
        involvedFiles: stub.involvedFiles,
        estimatedRepairTokens: evalRes.estimatedRepairTokens,
      })
      .returning();

    return NextResponse.json({ flow: created }, { status: 201 });
  } catch (error) {
    console.error("POST /api/projects/[id]/flows error:", error);
    return NextResponse.json({ error: "No se pudo crear el flujo." }, { status: 500 });
  }
}
