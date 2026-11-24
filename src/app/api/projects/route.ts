import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import {
  projectFiles,
  projects,
  qaFlows,
  repairRuns,
  type FlowStep,
  type ProjectFileRecord,
} from "@/db/schema";
import { ensureSeeded } from "@/db/seed";
import {
  buildVisualEvidence,
  estimateTokens,
  evaluateFlowDeterministically,
  extractStableSelectors,
} from "@/lib/mapper-engine";
import { asc, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

const createProjectSchema = z.object({
  name: z.string().trim().min(2).max(80),
  rootPath: z.string().trim().min(2).max(240),
  baseUrl: z.string().trim().min(4).max(200).default("http://localhost:3000"),
  framework: z.string().trim().min(2).max(80).default("Next.js · TypeScript"),
  sampleFileName: z.string().trim().min(2).max(160).optional(),
  sampleRoute: z.string().trim().min(1).max(120).optional(),
  sampleCode: z.string().max(40000).optional(),
});

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "")
      .slice(0, 48) +
    "-" +
    Math.floor(100 + Math.random() * 900)
  );
}

const DEFAULT_NEW_PROJECT_CODE = `"use client";
import { useState } from "react";

export default function ContactPage() {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [sent, setSent] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSent(true);
  }

  return (
    <form id="contact-form" onSubmit={handleSubmit} aria-label="Formulario de contacto">
      <input data-testid="contact-name" id="contact-name" name="name" type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nombre completo" />
      <input data-testid="contact-email" id="contact-email" name="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Correo electrónico" />
      <button id="btn-contact-submit" type="submit">Enviar consulta</button>
      {sent && <span data-testid="contact-status">Mensaje enviado</span>}
    </form>
  );
}`;

const DEFAULT_NEW_PROJECT_CSS = `.contact-card {
  width: 520px;
  padding: 24px;
  border-radius: 12px;
}`;

export async function GET() {
  try {
    await ensureSeeded();
    const allProjects = await db.select().from(projects).orderBy(asc(projects.id));
    const allFlows = await db.select().from(qaFlows);
    const allRepairs = await db.select().from(repairRuns);
    const allFiles = await db.select().from(projectFiles);

    const enriched = allProjects.map((p) => {
      const pFlows = allFlows.filter((f) => f.projectId === p.id);
      const pRepairs = allRepairs.filter((r) => r.projectId === p.id);
      const pFiles = allFiles.filter((f) => f.projectId === p.id);
      const selectorCount = pFiles.reduce((acc, f) => acc + (f.extractedSelectors?.length ?? 0), 0);
      return {
        ...p,
        counts: {
          total: pFlows.length,
          ok: pFlows.filter((f) => f.status === "OK").length,
          warning: pFlows.filter((f) => f.status === "ADVERTENCIA").length,
          failed: pFlows.filter((f) => f.status === "FALLIDO").length,
          selectors: selectorCount,
          indexedFiles: pFiles.length,
          aiTokensUsed: pRepairs.reduce((acc, r) => acc + r.totalTokens, 0),
          tokensSaved: pRepairs.reduce((acc, r) => acc + r.tokensSaved, 0),
        },
      };
    });

    return NextResponse.json({
      projects: enriched,
      groqEnvConfigured: Boolean(process.env.GROQ_API_KEY?.trim()),
    });
  } catch (error) {
    console.error("GET /api/projects error:", error);
    return NextResponse.json({ error: "No se pudieron cargar los proyectos." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const raw = await request.json();
    const parsed = createProjectSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Datos de proyecto inválidos.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { name, rootPath, baseUrl, framework } = parsed.data;
    const route = parsed.data.sampleRoute?.startsWith("/")
      ? parsed.data.sampleRoute
      : `/${parsed.data.sampleRoute || "contacto"}`;
    const filePath = parsed.data.sampleFileName || "src/app/contacto/page.tsx";
    const code = parsed.data.sampleCode?.trim() || DEFAULT_NEW_PROJECT_CODE;
    const slug = slugify(name);

    const [created] = await db
      .insert(projects)
      .values({
        slug,
        name,
        rootPath,
        baseUrl,
        framework,
        browserEngine: "chrome-headless-shell 134 · Playwright",
        totalFiles: 18,
        totalRepoTokens: Math.max(16400, estimateTokens(code) * 28),
        mapDurationMs: 1180,
        mapperTokensUsed: 0,
        status: "healthy",
      })
      .returning();

    const filesToInsert = [
      {
        filePath,
        language: filePath.endsWith(".css") ? "css" : filePath.endsWith(".ts") ? "ts" : "tsx",
        route,
        content: code,
      },
    ];

    // If user didn't supply custom CSS, include a realistic CSS module so layout checks work right away
    if (!filePath.endsWith(".css")) {
      filesToInsert.push({
        filePath: "src/styles/layout.css",
        language: "css",
        route,
        content: DEFAULT_NEW_PROJECT_CSS,
      });
    }

    const insertedFiles: ProjectFileRecord[] = [];
    for (const f of filesToInsert) {
      const selectors = extractStableSelectors(f.content, f.route);
      const [rec] = await db
        .insert(projectFiles)
        .values({
          projectId: created.id,
          filePath: f.filePath,
          language: f.language,
          route: f.route,
          content: f.content,
          originalContent: f.content,
          lineCount: f.content.split("\n").length,
          estimatedTokens: estimateTokens(f.content),
          extractedSelectors: selectors,
          isPatched: false,
        })
        .returning();
      insertedFiles.push(rec);
    }

    // Auto-generate Happy Path flow deterministically from extracted selectors (0 AI tokens!)
    const primaryFile = insertedFiles[0];
    const autoSteps: FlowStep[] = [
      {
        id: "s1",
        order: 1,
        action: "goto",
        selector: route,
        selectorStrategy: "url",
        label: `Abrir ruta ${route}`,
        value: `${baseUrl.replace(/\/$/, "")}${route}`,
        status: "OK",
        durationMs: 110,
      },
    ];

    let order = 2;
    for (const sel of primaryFile.extractedSelectors) {
      if (sel.element === "input" || sel.element === "textarea" || sel.element === "select") {
        autoSteps.push({
          id: `s${order}`,
          order,
          action: sel.element === "select" ? "select" : "fill",
          selector: sel.selector,
          selectorStrategy: sel.strategy,
          label: `Autocompletar ${sel.label}`,
          value: sel.heuristicValue || "valor-qa",
          fieldType: sel.fieldType || "text",
          heuristicRule: `heuristica:${sel.fieldType || "text"}`,
          status: "OK",
          durationMs: 56,
        });
        order++;
      } else if (sel.element === "button") {
        autoSteps.push({
          id: `s${order}`,
          order,
          action: "click",
          selector: sel.selector,
          selectorStrategy: sel.strategy,
          label: `Pulsar ${sel.label}`,
          value: "",
          expected: "Mutación DOM sin errores de consola",
          status: "OK",
          durationMs: 120,
        });
        order++;
      }
    }

    const baseFlowStub = {
      id: 0,
      projectId: created.id,
      code: "FLW-01",
      name: `Happy Path auto-detectado (${route})`,
      category: "happy_path",
      route,
      status: "OK",
      humanEdited: false,
      businessRule: "",
      durationMs: 390,
      steps: autoSteps,
      diagnostics: {
        summary: `Mapeado determinista inicial de ${route}: ${primaryFile.extractedSelectors.length} selectores estables extraídos (0 tokens IA).`,
        errorType: "none" as const,
        consoleErrors: [],
        networkEvents: [{ method: "GET", url: route, status: 200, durationMs: 64 }],
        domMutations: [
          { type: "childList" as const, target: route, summary: `${autoSteps.length} pasos generados automáticamente`, timestampMs: 180 },
        ],
        visualIssue: null,
      },
      involvedFiles: [primaryFile.filePath],
      estimatedRepairTokens: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const eval1 = evaluateFlowDeterministically(baseFlowStub, insertedFiles);
    const [fl1] = await db
      .insert(qaFlows)
      .values({
        projectId: created.id,
        code: "FLW-01",
        name: baseFlowStub.name,
        category: "happy_path",
        route,
        status: eval1.status,
        humanEdited: false,
        businessRule: "",
        durationMs: eval1.durationMs,
        steps: eval1.steps,
        diagnostics: eval1.diagnostics,
        involvedFiles: [primaryFile.filePath],
        estimatedRepairTokens: eval1.estimatedRepairTokens,
      })
      .returning();
    await db
      .update(qaFlows)
      .set({
        diagnostics: {
          ...eval1.diagnostics,
          visualEvidence: buildVisualEvidence({
            flowId: fl1.id,
            flowCode: fl1.code,
            route,
            category: "happy_path",
            involvedFiles: [primaryFile.filePath],
            resolved: eval1.status === "OK",
            wasPreviouslyBroken: false,
          }),
        },
      })
      .where(eq(qaFlows.id, fl1.id));

    let hasAnyIssue = eval1.status !== "OK";

    // Also inspect layout CSS automatically
    const cssFile = insertedFiles.find((f) => f.language === "css");
    if (cssFile) {
      const cssStub = {
        ...baseFlowStub,
        code: "FLW-02",
        name: `Auditoría responsiva móvil (${route})`,
        category: "visual",
        involvedFiles: [cssFile.filePath],
        steps: [
          {
            id: "s1",
            order: 1,
            action: "goto" as const,
            selector: route,
            selectorStrategy: "url" as const,
            label: "Cargar en viewport 375×812",
            value: `${baseUrl.replace(/\/$/, "")}${route}`,
            status: "OK" as const,
            durationMs: 120,
          },
          {
            id: "s2",
            order: 2,
            action: "assert_visual" as const,
            selector: ".contact-card",
            selectorStrategy: "css" as const,
            label: "Verificar ancho fijo y overflow",
            value: "scrollWidth <= 375",
            expected: "Sin desbordamiento horizontal",
            status: "OK" as const,
            durationMs: 280,
          },
        ],
      };
      const eval2 = evaluateFlowDeterministically(cssStub, insertedFiles);
      if (eval2.status !== "OK") hasAnyIssue = true;
      const [fl2] = await db
        .insert(qaFlows)
        .values({
          projectId: created.id,
          code: "FLW-02",
          name: cssStub.name,
          category: "visual",
          route,
          status: eval2.status,
          humanEdited: false,
          businessRule: "",
          durationMs: eval2.durationMs,
          steps: eval2.steps,
          diagnostics: eval2.diagnostics,
          involvedFiles: [cssFile.filePath],
          estimatedRepairTokens: eval2.estimatedRepairTokens,
        })
        .returning();
      await db
        .update(qaFlows)
        .set({
          diagnostics: {
            ...eval2.diagnostics,
            visualEvidence: buildVisualEvidence({
              flowId: fl2.id,
              flowCode: fl2.code,
              route,
              category: "visual",
              involvedFiles: [cssFile.filePath],
              resolved: eval2.status === "OK",
              wasPreviouslyBroken: eval2.status !== "OK",
            }),
          },
        })
        .where(eq(qaFlows.id, fl2.id));
    }

    await db
      .update(projects)
      .set({ status: hasAnyIssue ? "needs_repair" : "healthy" })
      .where(eq(projects.id, created.id));

    return NextResponse.json({ project: created }, { status: 201 });
  } catch (error) {
    console.error("POST /api/projects error:", error);
    return NextResponse.json({ error: "Error al crear y mapear el proyecto." }, { status: 500 });
  }
}
