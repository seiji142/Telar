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
  type ExtractedSelector,
} from "@/db/schema";
import { ensureSeeded } from "@/db/seed";
import {
  buildVisualEvidence,
  estimateTokens,
  extractStableSelectors,
} from "@/lib/mapper-engine";
import { verifyFlow, type VerificationEngine } from "@/lib/flow-verifier";
import { classifySourceClick } from "@/lib/discovery/click-policy";
import { ensureDiscoverStep } from "@/lib/discovery/plan";
import { joinRouteUrl, resolveUrlFlowTarget } from "@/lib/route-url";
import {
  ScanError,
  languageFor,
  planRouteInvolvement,
  resolveProjectRoot,
  scanProject,
  type ScannedFile,
} from "@/lib/project-scanner";
import { asc, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

/** An empty string means "not provided", not "invalid". */
const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const createProjectSchema = z.object({
  name: z.string().trim().min(2).max(80),
  rootPath: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(2).max(240).optional()
  ),
  // An external URL project has no folder: it audits one or more full URLs.
  urls: z.array(z.string().trim().min(8).max(2000)).max(12).optional(),
  baseUrl: z.string().trim().min(4).max(200).default("http://localhost:3000"),
  framework: z.string().trim().min(2).max(80).default("Next.js · TypeScript"),
  sampleFileName: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(2).max(160).optional()
  ),
  sampleRoute: z.preprocess(emptyToUndefined, z.string().trim().min(1).max(120).optional()),
  sampleCode: z.preprocess(emptyToUndefined, z.string().max(40000).optional()),
});

/** Upper bound on auto-generated flows so one huge repo cannot flood the map. */
const MAX_AUTO_FLOWS = 12;
/** Upper bound on steps taken from a single route. */
const MAX_STEPS_PER_FLOW = 10;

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

/**
 * Creates a project that audits remote URLs instead of a folder.
 *
 * There is no source to index and nothing to repair, so the flow is a single
 * navigation and every verdict comes from what the real browser observes. The
 * URL is used verbatim: rebuilding it from `baseUrl` plus a route would corrupt
 * a token carried in the query string.
 */
async function createUrlProject(params: {
  name: string;
  slug: string;
  urls: string[];
  framework: string;
}): Promise<NextResponse> {
  const invalid = params.urls.find((value) => !/^https?:\/\//i.test(value));
  if (invalid) {
    return NextResponse.json({ error: `La URL tiene que empezar con http:// o https://: ${invalid}` }, { status: 400 });
  }

  let origin: string;
  try {
    origin = new URL(params.urls[0]).origin;
  } catch {
    return NextResponse.json({ error: "No se pudo interpretar la URL indicada." }, { status: 400 });
  }

  const [created] = await db
    .insert(projects)
    .values({
      slug: params.slug,
      name: params.name,
      rootPath: "",
      baseUrl: origin,
      framework: params.framework,
      mode: "url",
      urls: params.urls.join("\n"),
      browserEngine: "chrome-headless-shell 134 · Playwright + @axe-core",
      totalFiles: 0,
      totalRepoTokens: 0,
      mapDurationMs: 0,
      mapperTokensUsed: 0,
      status: "healthy",
    })
    .returning();

  let hasAnyIssue = false;
  const enginesUsed = new Set<VerificationEngine>();
  const createdFlows: { code: string; route: string; status: string }[] = [];

  for (const [index, url] of params.urls.entries()) {
    const code = `EXT-${String(index + 1).padStart(2, "0")}`;
    const target = resolveUrlFlowTarget(url);
    const route = target?.route ?? "/";
    // Each remote app is its own origin: using the first URL's origin here
    // would hide 4xx/5xx responses from every later accepted origin.
    const flowOrigin = target?.origin ?? origin;

    const steps: FlowStep[] = [
      {
        id: "s1",
        order: 1,
        action: "goto",
        selector: route,
        selectorStrategy: "url",
        label: `Abrir ${url}`,
        value: url,
        status: "OK",
        durationMs: 110,
      },
    ];

    const flowStub = {
      id: 0,
      projectId: created.id,
      code,
      name: `Auditoría pasiva de ${route}`,
      category: "happy_path" as const,
      route,
      status: "OK" as const,
      humanEdited: true,
      businessRule: "",
      durationMs: 390,
      steps,
      diagnostics: {
        summary: `Auditoría pasiva de ${url}: navegación, captura y axe (sin acciones sobre la página).`,
        errorType: "none" as const,
        consoleErrors: [],
        networkEvents: [],
        domMutations: [],
        visualIssue: null,
      },
      involvedFiles: [] as string[],
      estimatedRepairTokens: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const [insertedFlow] = await db
      .insert(qaFlows)
      .values({
        projectId: created.id,
        code,
        name: flowStub.name,
        category: flowStub.category,
        route,
        status: "OK",
        humanEdited: false,
        businessRule: "",
        durationMs: flowStub.durationMs,
        steps,
        diagnostics: flowStub.diagnostics,
        involvedFiles: [],
        estimatedRepairTokens: 0,
      })
      .returning();

    const evaluation = await verifyFlow({
      flow: { ...flowStub, id: insertedFlow.id },
      files: [],
      projectId: created.id,
      baseUrl: flowOrigin,
      useFixtureRules: false,
    });
    if (evaluation.status !== "OK") hasAnyIssue = true;
    enginesUsed.add(evaluation.engine);

    await db
      .update(qaFlows)
      .set({
        status: evaluation.status,
        durationMs: evaluation.durationMs,
        steps: evaluation.steps,
        estimatedRepairTokens: evaluation.estimatedRepairTokens,
        diagnostics: {
          ...evaluation.diagnostics,
          visualEvidence:
            evaluation.diagnostics.visualEvidence ??
            buildVisualEvidence({
              flowId: insertedFlow.id,
              flowCode: insertedFlow.code,
              route,
              category: flowStub.category,
              involvedFiles: [],
              resolved: evaluation.status === "OK",
              wasPreviouslyBroken: evaluation.status !== "OK",
            }),
        },
      })
      .where(eq(qaFlows.id, insertedFlow.id));

    createdFlows.push({ code, route, status: evaluation.status });
  }

  await db
    .update(projects)
    .set({ status: hasAnyIssue ? "needs_repair" : "healthy", lastMappedAt: new Date() })
    .where(eq(projects.id, created.id));

  return NextResponse.json(
    {
      project: created,
      scan: {
        mode: "url",
        urls: params.urls,
        flowsCreated: createdFlows.length,
        routes: createdFlows.map((flow) => flow.route),
        filesIndexed: 0,
        engines: [...enginesUsed],
      },
      flows: createdFlows,
    },
    { status: 201 }
  );
}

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
      groqSecondaryConfigured: Boolean(process.env.GROQ_API_KEY_2?.trim()),
    });
  } catch (error) {
    console.error("GET /api/projects error:", error);
    return NextResponse.json({ error: "No se pudieron cargar los proyectos." }, { status: 500 });
  }
}

/**
 * Reads the project folder from disk, indexes its source files and derives one
 * flow per detected route. Everything here is deterministic: 0 AI tokens.
 *
 * If the folder cannot be read, the caller may still supply a single code
 * snippet, which is indexed as the only file of the project.
 */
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

    const { name, baseUrl, framework } = parsed.data;
    const slug = slugify(name);

    const urls = (parsed.data.urls ?? []).map((value) => value.trim()).filter(Boolean);
    if (urls.length > 0) {
      return await createUrlProject({ name, slug, urls, framework });
    }

    const rootPathInput = parsed.data.rootPath;
    if (!rootPathInput) {
      return NextResponse.json(
        { error: "Indicá una carpeta del proyecto o al menos una URL." },
        { status: 400 }
      );
    }

    let scannedFiles: ScannedFile[];
    let resolvedRoot: string;
    let skippedFiles = 0;
    let truncated = false;
    let usedSnippetFallback = false;

    try {
      const scan = await scanProject(rootPathInput);
      scannedFiles = scan.files;
      resolvedRoot = scan.rootPath;
      skippedFiles = scan.skippedFiles;
      truncated = scan.truncated;
    } catch (error) {
      const manualCode = parsed.data.sampleCode?.trim();
      if (!manualCode) {
        const message =
          error instanceof ScanError
            ? error.message
            : "No se pudo leer la carpeta del proyecto. Revisá la ruta e intentá de nuevo.";
        return NextResponse.json({ error: message }, { status: 400 });
      }

      // Explicit fallback: the user pasted a snippet and no folder was readable.
      const manualRoute = parsed.data.sampleRoute?.startsWith("/")
        ? parsed.data.sampleRoute
        : `/${parsed.data.sampleRoute || "contacto"}`;
      const manualPath = parsed.data.sampleFileName || "src/app/contacto/page.tsx";
      resolvedRoot = resolveProjectRoot(rootPathInput);
      scannedFiles = [
        {
          filePath: manualPath,
          language: languageFor(manualPath),
          route: manualRoute,
          content: manualCode,
          bytes: Buffer.byteLength(manualCode, "utf8"),
          isRouteFile: true,
        },
        {
          filePath: "src/styles/layout.css",
          language: "css",
          route: manualRoute,
          content: DEFAULT_NEW_PROJECT_CSS,
          bytes: DEFAULT_NEW_PROJECT_CSS.length,
          isRouteFile: false,
        },
      ];
      usedSnippetFallback = true;
    }

    const totalRepoTokens = scannedFiles.reduce(
      (sum, file) => sum + estimateTokens(file.content),
      0
    );

    const [created] = await db
      .insert(projects)
      .values({
        slug,
        name,
        rootPath: resolvedRoot,
        baseUrl,
        framework,
        browserEngine: "chrome-headless-shell 134 · Playwright",
        totalFiles: scannedFiles.length,
        totalRepoTokens,
        mapDurationMs: 0,
        mapperTokensUsed: 0,
        status: "healthy",
      })
      .returning();

    const insertedFiles: ProjectFileRecord[] = [];
    for (const file of scannedFiles) {
      const selectors = extractStableSelectors(file.content, file.route);
      const [record] = await db
        .insert(projectFiles)
        .values({
          projectId: created.id,
          filePath: file.filePath,
          language: file.language,
          route: file.route,
          content: file.content,
          originalContent: file.content,
          lineCount: file.content.split("\n").length,
          estimatedTokens: estimateTokens(file.content),
          extractedSelectors: selectors,
          isPatched: false,
        })
        .returning();
      insertedFiles.push(record);
    }

    // One flow per route that actually has a page, so the map reflects the
    // routes found on disk instead of a single hardcoded sample screen. Each
    // route is attached to the files it imports, not to a guessed path.
    const recordsByPath = new Map(insertedFiles.map((file) => [file.filePath, file]));
    const involvement = planRouteInvolvement(scannedFiles);
    const routeFilePaths = new Set(
      scannedFiles.filter((file) => file.isRouteFile).map((file) => file.filePath)
    );

    const pageRoutes = [...involvement.keys()]
      .filter((route) => (involvement.get(route) ?? []).some((path) => routeFilePaths.has(path)))
      .sort((a, b) => (a === "/" ? -1 : b === "/" ? 1 : a.localeCompare(b)));

    const targetRoutes = (pageRoutes.length > 0 ? pageRoutes : [...involvement.keys()].sort()).slice(
      0,
      MAX_AUTO_FLOWS
    );

    let hasAnyIssue = false;
    let flowIndex = 0;
    const enginesUsed = new Set<VerificationEngine>();

    for (const route of targetRoutes) {
      flowIndex += 1;
      const code = `FLW-${String(flowIndex).padStart(2, "0")}`;
      const involvedFiles = (involvement.get(route) ?? []).filter((path) => recordsByPath.has(path));
      const routeFiles = involvedFiles
        .map((path) => recordsByPath.get(path))
        .filter((file): file is ProjectFileRecord => Boolean(file));

      const selectors: ExtractedSelector[] = [];
      const seenSelectors = new Set<string>();
      for (const file of routeFiles) {
        for (const selector of file.extractedSelectors ?? []) {
          if (seenSelectors.has(selector.selector)) continue;
          seenSelectors.add(selector.selector);
          selectors.push(selector);
        }
      }

      const steps: FlowStep[] = [
        {
          id: "s1",
          order: 1,
          action: "goto",
          selector: route,
          selectorStrategy: "url",
          label: `Abrir ruta ${route}`,
          value: joinRouteUrl(baseUrl, route),
          status: "OK",
          durationMs: 110,
        },
      ];

      let order = 2;
      for (const selector of selectors.slice(0, MAX_STEPS_PER_FLOW)) {
        if (
          selector.element === "input" ||
          selector.element === "textarea" ||
          selector.element === "select"
        ) {
          steps.push({
            id: `s${order}`,
            order,
            action: selector.element === "select" ? "select" : "fill",
            selector: selector.selector,
            selectorStrategy: selector.strategy,
            label: `Autocompletar ${selector.label}`,
            value: selector.heuristicValue || "valor-qa",
            fieldType: selector.fieldType || "text",
            heuristicRule: `heuristica:${selector.fieldType || "text"}`,
            status: "OK",
            durationMs: 56,
          });
          order += 1;
        } else if (selector.element === "button") {
          const decision = classifySourceClick(
            selector.selector,
            routeFiles.map((file) => file.content)
          );
          if (!decision.click) continue;
          steps.push({
            id: `s${order}`,
            order,
            action: "click",
            selector: selector.selector,
            selectorStrategy: selector.strategy,
            label: `Pulsar ${selector.label}`,
            value: "",
            expected: "Mutación DOM sin errores de consola",
            heuristicRule: "auto:click",
            status: "OK",
            durationMs: 120,
          });
          order += 1;
        }
      }

      const plannedSteps = ensureDiscoverStep(steps);

      const flowStub = {
        id: 0,
        projectId: created.id,
        code,
        name: `Happy Path auto-detectado (${route})`,
        category: "happy_path" as const,
        route,
        status: "OK" as const,
        humanEdited: false,
        businessRule: "",
        durationMs: 390,
        steps: plannedSteps,
        diagnostics: {
          summary: `Mapeado determinista de ${route}: ${selectors.length} selectores estables extraídos de ${involvedFiles.length} archivo(s) (0 tokens IA).`,
          errorType: "none" as const,
          consoleErrors: [],
          networkEvents: [{ method: "GET", url: route, status: 200, durationMs: 64 }],
          domMutations: [
            {
              type: "childList" as const,
              target: route,
              summary: `${steps.length} pasos generados automáticamente`,
              timestampMs: 180,
            },
          ],
          visualIssue: null,
        },
        involvedFiles,
        estimatedRepairTokens: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      // Insert first so the flow has an id: the real runner addresses its
      // captures through /api/snapshots/<id>/..., and evidence needs that id.
      const [insertedFlow] = await db
        .insert(qaFlows)
        .values({
          projectId: created.id,
          code,
          name: flowStub.name,
          category: flowStub.category,
          route,
          status: "OK",
          humanEdited: false,
          businessRule: "",
          durationMs: flowStub.durationMs,
          steps: plannedSteps,
          diagnostics: flowStub.diagnostics,
          involvedFiles,
          estimatedRepairTokens: 0,
        })
        .returning();

      const evaluation = await verifyFlow({
        flow: { ...flowStub, id: insertedFlow.id },
        files: insertedFiles,
        projectId: created.id,
        baseUrl,
        useFixtureRules: false,
      });
      if (evaluation.status !== "OK") hasAnyIssue = true;
      enginesUsed.add(evaluation.engine);

      await db
        .update(qaFlows)
        .set({
          status: evaluation.status,
          durationMs: evaluation.durationMs,
          steps: evaluation.steps,
          estimatedRepairTokens: evaluation.estimatedRepairTokens,
          diagnostics: {
            ...evaluation.diagnostics,
            // A static verdict has no real capture, so describe the scene it
            // would show. A real run already carries its own evidence.
            visualEvidence:
              evaluation.diagnostics.visualEvidence ??
              buildVisualEvidence({
                flowId: insertedFlow.id,
                flowCode: insertedFlow.code,
                route,
                category: flowStub.category,
                involvedFiles,
                resolved: evaluation.status === "OK",
                wasPreviouslyBroken: evaluation.status !== "OK",
              }),
          },
        })
        .where(eq(qaFlows.id, insertedFlow.id));
    }

    await db
      .update(projects)
      .set({ status: hasAnyIssue ? "needs_repair" : "healthy" })
      .where(eq(projects.id, created.id));

    return NextResponse.json(
      {
        project: created,
        scan: {
          rootPath: resolvedRoot,
          filesIndexed: insertedFiles.length,
          flowsCreated: flowIndex,
          routes: targetRoutes,
          skippedFiles,
          truncated,
          usedSnippetFallback,
          engines: [...enginesUsed],
        },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("POST /api/projects error:", error);
    return NextResponse.json({ error: "Error al crear y mapear el proyecto." }, { status: 500 });
  }
}
