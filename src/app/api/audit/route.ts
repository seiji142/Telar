import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { auditTasks } from "@/db/schema";
import { ensureSeeded } from "@/db/seed";
import {
  AUDIT_FINDINGS,
  AUDIT_SUMMARY,
  IMPROVEMENT_TIMING_GUIDE,
  OPTIMAL_MODULES,
  UI_UX_LIBRARIES,
} from "@/lib/architecture-audit";
import { asc, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

const patchTaskSchema = z.object({
  id: z.number().int().positive(),
  completed: z.boolean().optional(),
  notes: z.string().max(600).optional(),
});

const createTaskSchema = z.object({
  phase: z.number().int().min(1).max(5),
  layer: z.enum(["capa-1", "capa-2", "capa-3", "contrato", "infra"]),
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().min(3).max(600),
  modulePath: z.string().trim().min(2).max(160),
  priority: z.enum(["critica", "alta", "media"]).default("alta"),
  effort: z.string().trim().min(1).max(40).default("2 días"),
});

const PHASE_TITLES: Record<number, string> = {
  1: "Fase 1 · Contrato y Base Local",
  2: "Fase 2 · Mapeador Determinista + Índice AST",
  3: "Fase 3 · Consola Control UI (Human-in-the-Loop)",
  4: "Fase 4 · Agente Reparador Groq + Sandbox",
  5: "Fase 5 · Escala Multi-Archivo y Regresión",
};

export async function GET() {
  try {
    await ensureSeeded();
    const tasks = await db
      .select()
      .from(auditTasks)
      .orderBy(asc(auditTasks.phase), asc(auditTasks.id));
    return NextResponse.json({
      summary: AUDIT_SUMMARY,
      findings: AUDIT_FINDINGS,
      modules: OPTIMAL_MODULES,
      uiLibraries: UI_UX_LIBRARIES,
      timingGuide: IMPROVEMENT_TIMING_GUIDE,
      tasks,
    });
  } catch (error) {
    console.error("GET /api/audit error:", error);
    return NextResponse.json({ error: "Error cargando auditoría." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const raw = await request.json();
    const parsed = patchTaskSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ error: "Datos inválidos." }, { status: 400 });
    }
    const [existing] = await db
      .select()
      .from(auditTasks)
      .where(eq(auditTasks.id, parsed.data.id));
    if (!existing) {
      return NextResponse.json({ error: "Hito no encontrado." }, { status: 404 });
    }
    const [updated] = await db
      .update(auditTasks)
      .set({
        completed: parsed.data.completed ?? existing.completed,
        notes: parsed.data.notes ?? existing.notes,
      })
      .where(eq(auditTasks.id, existing.id))
      .returning();

    return NextResponse.json({ task: updated });
  } catch (error) {
    console.error("PATCH /api/audit error:", error);
    return NextResponse.json({ error: "No se pudo actualizar el hito." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const raw = await request.json();
    const parsed = createTaskSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Completa título, descripción y módulo.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    const d = parsed.data;
    const [created] = await db
      .insert(auditTasks)
      .values({
        phase: d.phase,
        phaseTitle: PHASE_TITLES[d.phase] ?? `Fase ${d.phase}`,
        layer: d.layer,
        title: d.title,
        description: d.description,
        modulePath: d.modulePath,
        priority: d.priority,
        effort: d.effort,
        completed: false,
        notes: "",
      })
      .returning();

    return NextResponse.json({ task: created }, { status: 201 });
  } catch (error) {
    console.error("POST /api/audit error:", error);
    return NextResponse.json({ error: "Error creando tarea del plan." }, { status: 500 });
  }
}
