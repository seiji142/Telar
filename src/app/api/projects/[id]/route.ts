import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  improvementSuggestions,
  projectFiles,
  projects,
  qaFlows,
  repairRuns,
  type FlowStep,
} from "@/db/schema";
import { ensureSeeded } from "@/db/seed";
import { buildProjectMapContract, buildVisualEvidence } from "@/lib/mapper-engine";
import { verifyFlow } from "@/lib/flow-verifier";
import { isUrlProject } from "@/lib/project-mode";
import { externalProviderEnabled } from "@/lib/repair-routing";
import { defaultWorktreesRoot, removeSandbox, sandboxPathFor } from "@/lib/repair-sandbox";
import { normalizeUrlBaseUrl, parseExternalUrls } from "@/lib/url-project";
import { asc, desc, eq } from "drizzle-orm";
import { z } from "zod";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await ensureSeeded();
    const { id } = await context.params;
    const projectId = Number(id);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      return NextResponse.json({ error: "ID de proyecto inválido." }, { status: 400 });
    }

    const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
    if (!project) {
      return NextResponse.json({ error: "Proyecto no encontrado." }, { status: 404 });
    }

    const [files, flows, repairs, suggestions] = await Promise.all([
      db.select().from(projectFiles).where(eq(projectFiles.projectId, projectId)).orderBy(asc(projectFiles.filePath)),
      db.select().from(qaFlows).where(eq(qaFlows.projectId, projectId)).orderBy(asc(qaFlows.code)),
      db.select().from(repairRuns).where(eq(repairRuns.projectId, projectId)).orderBy(desc(repairRuns.createdAt)),
      db
        .select()
        .from(improvementSuggestions)
        .where(eq(improvementSuggestions.projectId, projectId))
        .orderBy(asc(improvementSuggestions.id)),
    ]);

    const contract = buildProjectMapContract(project, files, flows, repairs, suggestions);

    return NextResponse.json({
      project,
      files,
      flows,
      repairs,
      suggestions,
      contract,
      groqEnvConfigured: Boolean(process.env.GROQ_API_KEY?.trim()),
      groqSecondaryConfigured: Boolean(process.env.GROQ_API_KEY_2?.trim()),
      // Machine-level switch only: the project flag lives on `project`. The
      // panel disables the toggle when this is false.
      externalProviderConfigured: externalProviderEnabled(),
    });
  } catch (error) {
    console.error("GET /api/projects/[id] error:", error);
    return NextResponse.json({ error: "Error cargando detalle del proyecto." }, { status: 500 });
  }
}

const patchProjectSchema = z
  .object({
    allowExternalProvider: z.boolean().optional(),
    urls: z.array(z.string().trim().min(8).max(2000)).min(1).max(12).optional(),
    baseUrl: z.string().trim().min(4).max(200).optional(),
  })
  .refine(
    (data) =>
      data.allowExternalProvider !== undefined ||
      data.urls !== undefined ||
      data.baseUrl !== undefined,
    { message: "Se esperaba allowExternalProvider, urls o baseUrl." }
  );

function gotoStepFor(url: string, route: string): FlowStep {
  return {
    id: "s1",
    order: 1,
    action: "goto",
    selector: route,
    selectorStrategy: "url",
    label: `Abrir ${url}`,
    value: url,
    status: "OK",
    durationMs: 110,
  };
}

/**
 * Updates a URL project's targets without recreating the project. Existing
 * EXT-* flows are reused in order so their identity survives; each one is
 * re-audited against the origin of its new URL and the same rules as the alta
 * (verbatim URL, passive navigation, no folder scan).
 */
async function syncExternalFlows(
  projectId: number,
  targets: Array<{ url: string; origin: string; route: string }>,
  fallbackOrigin: string
): Promise<boolean> {
  const existingFlows = await db
    .select()
    .from(qaFlows)
    .where(eq(qaFlows.projectId, projectId))
    .orderBy(asc(qaFlows.code));
  const externalFlows = existingFlows.filter((flow) => flow.code.startsWith("EXT-"));

  let hasAnyIssue = false;
  const keptIds = new Set<number>();
  for (const [index, target] of targets.entries()) {
    const code = `EXT-${String(index + 1).padStart(2, "0")}`;
    const existing = externalFlows.find((flow) => flow.code === code) ?? externalFlows[index] ?? null;
    const keptSteps = existing
      ? existing.steps
          .filter((step) => step.origin !== "discovered" && step.action !== "discover" && step.action !== "goto")
          .map((step, stepIndex) => ({ ...step, order: stepIndex + 2 }))
      : [];
    const steps: FlowStep[] = [gotoStepFor(target.url, target.route), ...keptSteps];

    let flowId = existing?.id ?? 0;
    let codeForRun = code;
    if (existing) {
      await db
        .update(qaFlows)
        .set({
          code,
          route: target.route,
          steps,
          involvedFiles: [],
          humanEdited: existing.humanEdited,
          updatedAt: new Date(),
        })
        .where(eq(qaFlows.id, existing.id));
    } else {
      const [inserted] = await db
        .insert(qaFlows)
        .values({
          projectId,
          code,
          name: `Auditoría pasiva de ${target.route}`,
          category: "happy_path",
          route: target.route,
          status: "OK",
          humanEdited: false,
          businessRule: "",
          durationMs: 390,
          steps,
          diagnostics: {
            summary: `Auditoría pasiva de ${target.url}: navegación, captura y axe (sin acciones sobre la página).`,
            errorType: "none",
            consoleErrors: [],
            networkEvents: [],
            domMutations: [],
            visualIssue: null,
          },
          involvedFiles: [],
          estimatedRepairTokens: 0,
        })
        .returning();
      flowId = inserted.id;
      codeForRun = inserted.code;
    }
    keptIds.add(flowId);

    const flowName = existing?.name ?? `Auditoría pasiva de ${target.route}`;
    const evaluation = await verifyFlow({
      flow: {
        id: flowId,
        projectId,
        code: codeForRun,
        name: flowName,
        category: "happy_path",
        route: target.route,
        status: "OK",
        humanEdited: existing?.humanEdited ?? false,
        businessRule: existing?.businessRule ?? "",
        durationMs: existing?.durationMs ?? 390,
        steps,
        diagnostics: {
          summary: `Auditoría pasiva de ${target.url}: navegación, captura y axe (sin acciones sobre la página).`,
          errorType: "none",
          consoleErrors: [],
          networkEvents: [],
          domMutations: [],
          visualIssue: null,
        },
        involvedFiles: [],
        estimatedRepairTokens: 0,
        createdAt: existing?.createdAt ?? new Date(),
        updatedAt: new Date(),
      },
      files: [],
      projectId,
      baseUrl: target.origin || fallbackOrigin,
      useFixtureRules: false,
    });
    if (evaluation.status !== "OK") hasAnyIssue = true;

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
              flowId,
              flowCode: codeForRun,
              route: target.route,
              category: "happy_path",
              involvedFiles: [],
              resolved: evaluation.status === "OK",
              wasPreviouslyBroken: evaluation.status !== "OK",
            }),
        },
        updatedAt: new Date(),
      })
      .where(eq(qaFlows.id, flowId));
  }

  for (const extra of externalFlows) {
    if (!keptIds.has(extra.id)) {
      await db.delete(qaFlows).where(eq(qaFlows.id, extra.id));
    }
  }
  return hasAnyIssue;
}

/**
 * The per-project switch for the external provider. It never replaces the
 * machine opt-in: with `GEMINI_API_KEY` or `REPAIR_ALLOW_EXTERNAL_PROVIDER`
 * missing, turning it on does nothing and the router stays local.
 *
 * URL projects can also update their `urls`/`baseUrl` list: the EXT-* flows
 * follow the new targets and are re-audited instead of recreating the project.
 */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = Number(id);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      return NextResponse.json({ error: "ID de proyecto inválido." }, { status: 400 });
    }
    const parsed = patchProjectSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Se esperaba { allowExternalProvider } o { urls, baseUrl } válidos." },
        { status: 400 }
      );
    }

    const [existing] = await db.select().from(projects).where(eq(projects.id, projectId));
    if (!existing) {
      return NextResponse.json({ error: "Proyecto no encontrado." }, { status: 404 });
    }

    const { allowExternalProvider, urls, baseUrl } = parsed.data;
    const wantsUrlEdit = urls !== undefined || baseUrl !== undefined;
    if (wantsUrlEdit && !isUrlProject(existing)) {
      return NextResponse.json(
        { error: "Solo se pueden editar urls/baseUrl de un proyecto de URL externa." },
        { status: 400 }
      );
    }

    let nextUrls = existing.urls;
    let nextBaseUrl = existing.baseUrl;
    let parsedTargets: Array<{ url: string; origin: string; route: string }> | null = null;

    if (urls !== undefined) {
      const result = parseExternalUrls(urls);
      if (!result.ok) {
        return NextResponse.json({ error: result.error }, { status: 400 });
      }
      parsedTargets = result.targets;
      nextUrls = parsedTargets.map((target) => target.url).join("\n");
      nextBaseUrl = result.baseUrl;
    }
    if (baseUrl !== undefined) {
      const normalized = normalizeUrlBaseUrl(baseUrl);
      if (!normalized) {
        return NextResponse.json(
          { error: "baseUrl tiene que empezar con http:// o https://." },
          { status: 400 }
        );
      }
      nextBaseUrl = normalized;
    }

    let hasAnyIssue: boolean | null = null;
    if (parsedTargets) {
      hasAnyIssue = await syncExternalFlows(projectId, parsedTargets, nextBaseUrl);
    }

    const updates: {
      allowExternalProvider?: boolean;
      urls?: string;
      baseUrl?: string;
      status?: string;
      lastMappedAt?: Date;
    } = {};
    if (allowExternalProvider !== undefined) updates.allowExternalProvider = allowExternalProvider;
    if (wantsUrlEdit) {
      updates.urls = nextUrls;
      updates.baseUrl = nextBaseUrl;
    }
    if (hasAnyIssue !== null) {
      updates.status = hasAnyIssue ? "needs_repair" : "healthy";
      updates.lastMappedAt = new Date();
    }

    const [updated] = await db
      .update(projects)
      .set(updates)
      .where(eq(projects.id, projectId))
      .returning();
    return NextResponse.json({ project: updated });
  } catch (error) {
    console.error("PATCH /api/projects/[id] error:", error);
    return NextResponse.json({ error: "No se pudo actualizar el proyecto." }, { status: 500 });
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = Number(id);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      return NextResponse.json({ error: "ID inválido." }, { status: 400 });
    }
    const [deleted] = await db.delete(projects).where(eq(projects.id, projectId)).returning();
    if (!deleted) {
      return NextResponse.json({ error: "Proyecto no encontrado." }, { status: 404 });
    }
    // Its sandbox is a git worktree of the audited repo left under storage/:
    // without this the folder and its registration stayed forever. A failure
    // here is logged, never turned into a 500 for a row that is already gone.
    try {
      await removeSandbox({
        sandboxRoot: sandboxPathFor(defaultWorktreesRoot(), projectId),
        projectRoot: deleted.rootPath,
      });
    } catch (cleanupError) {
      console.error("DELETE /api/projects/[id] sandbox cleanup:", cleanupError);
    }
    return NextResponse.json({ deletedId: deleted.id });
  } catch (error) {
    console.error("DELETE /api/projects/[id] error:", error);
    return NextResponse.json({ error: "No se pudo eliminar el proyecto." }, { status: 500 });
  }
}
