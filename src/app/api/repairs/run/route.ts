import { NextResponse } from "next/server";
import { access, copyFile, readdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { db } from "@/db";
import { projectFiles, projects, qaFlows, repairRuns } from "@/db/schema";
import { estimateTokens, extractStableSelectors, isFixtureProject } from "@/lib/mapper-engine";
import { verifyFlow } from "@/lib/flow-verifier";
import { writeProjectFile } from "@/lib/project-writer";
import { findingFileName, findingsDirectory, repairCaptureFileName, screenFileName, screensDirectory } from "@/lib/screens";
import { runSurgicalRepair } from "@/lib/repair-agent";
import { typecheckProject, diagnosticKey, introducedDiagnostics } from "@/lib/project-typecheck";
import {
  beginRepair,
  defaultWorktreesRoot,
  endRepair,
  ensureSandbox,
  isolationActive,
  sandboxPathFor,
  seedSandbox,
  writeInSandbox,
} from "@/lib/repair-sandbox";
import { promotePatch } from "@/lib/repair-promote";
import { failingChecks, repairStatusFor } from "@/lib/repair-status";
import { isUrlProject, URL_ONLY_DIAGNOSIS_MESSAGE } from "@/lib/project-mode";
import { recheckProbe, targetProbe } from "@/lib/discovery/recheck";
import {
  auditEvidenceFrom,
  evidenceTargetsFromAudit,
  evidenceTargetsFromDiscovery,
  evidenceTargetsFromSteps,
  findingEvidenceFrom,
  mergeEvidenceTargets,
} from "@/lib/discovery/evidence";
import { remainingTargets } from "@/lib/repair-targets";
import { fileSelectors } from "@/lib/axe-targets";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

// Models available to a Groq account vary. This list is what the configured key
// can reach; an unknown model answers 404 and the local engine takes over.
const ALLOWED_MODELS = [
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
  "qwen/qwen3.8-27b",
] as const;

const runRepairSchema = z.object({
  flowId: z.number().int().positive(),
  // `auto` is the default: the router classifies the targets and picks the model.
  // A concrete id still works and pins it, disabling classification.
  model: z.enum([...ALLOWED_MODELS, "auto"]).default("auto"),
  groqApiKey: z.string().max(200).optional(),
});

export async function POST(request: Request) {
  let lockedProjectId: number | null = null;
  try {
    const raw = await request.json();
    const parsed = runRepairSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Parámetros de reparación inválidos.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { flowId, model, groqApiKey } = parsed.data;
    const [flow] = await db.select().from(qaFlows).where(eq(qaFlows.id, flowId));
    if (!flow) {
      return NextResponse.json({ error: "Flujo no encontrado." }, { status: 404 });
    }

    const [project] = await db.select().from(projects).where(eq(projects.id, flow.projectId));
    if (!project) {
      return NextResponse.json({ error: "Proyecto no encontrado." }, { status: 404 });
    }

    if (isUrlProject(project)) {
      return NextResponse.json({ error: URL_ONLY_DIAGNOSIS_MESSAGE }, { status: 400 });
    }

    if (flow.status === "OK") {
      return NextResponse.json(
        {
          error:
            "Este flujo ya está en estado OK. Capa 3 solo se activa sobre flujos FALLIDO o ADVERTENCIA para ahorrar tokens.",
        },
        { status: 400 }
      );
    }

    // Two runs of the same project share one sandbox, and the second one resets
    // it: the first would compile a tree without its own patch. Refusing here is
    // the honest answer; the panel can retry when the other run ends.
    if (!beginRepair(project.id)) {
      return NextResponse.json(
        { error: "Ya hay una reparación en curso para este proyecto. Esperá a que termine." },
        { status: 409 }
      );
    }
    lockedProjectId = project.id;

    const files = await db
      .select()
      .from(projectFiles)
      .where(eq(projectFiles.projectId, project.id));

    // Verification rewrites both frames of the flow, and any later mapping does
    // it again. The run's evidence is frozen under a capture id of its own, so
    // the history never shows a page somebody else captured.
    const screens = screensDirectory(project.id);
    const captureId = Date.now().toString(36);
    const viewports = ["mobile", "desktop"] as const;
    const livePath = (phase: "inicio" | "fin", viewport: (typeof viewports)[number]) =>
      path.join(screens, screenFileName(flow.code, phase, viewport));
    const frozenPath = (phase: "inicio" | "fin", viewport: (typeof viewports)[number]) =>
      path.join(screens, repairCaptureFileName(flow.code, captureId, phase, viewport));

    let preserved = false;
    for (const viewport of viewports) {
      try {
        await copyFile(livePath("inicio", viewport), frozenPath("inicio", viewport));
        preserved = true;
      } catch {
        // No frame yet (the flow was never run): the fallback serves the live one.
      }
    }

    // Same rule for the per-finding crops: what the page looked like before the
    // patch is the half of the pair that cannot be recreated afterwards. The
    // discovery report keeps both viewports; the merged steps only keep one.
    const evidenceTargets = mergeEvidenceTargets(
      evidenceTargetsFromDiscovery(flow.diagnostics.discovery),
      evidenceTargetsFromSteps(flow.steps),
      // Audit findings (tap targets, axe rules) had no frame of their own: the
      // offender was only shown by the probe that happened to be nearby.
      evidenceTargetsFromAudit(flow.diagnostics)
    );
    await copyFindingPhase(project.id, flow.code, "antes");

    // The patch is tested first in a worktree of the project, outside its
    // folder. Without a repo there is no isolation: it behaves as before and the
    // verdict says so, instead of promising a guarantee it cannot keep.
    const sandbox = await ensureSandbox({
      projectRoot: project.rootPath,
      sandboxRoot: sandboxPathFor(defaultWorktreesRoot(), project.id),
    });
    let isolated = isolationActive(sandbox);
    if (isolated) {
      const involved = new Set(flow.involvedFiles);
      await seedSandbox(
        sandbox,
        files.filter((file) => involved.has(file.filePath)).map((file) => ({ filePath: file.filePath, content: file.content }))
      );
    }
    // Patch, baseline and gate must all speak about the same tree.
    let buildRoot = isolated ? sandbox.root : project.rootPath;

    // Baseline: compiling before the first patch separates "this patch broke
    // the build" from "the project already did not compile". Without it every
    // patch on a broken project would be rejected and the feature would look
    // like a regression of the repair agent.
    let baselineGate = await typecheckProject({ rootPath: buildRoot });

    // No compiler means no judge: a patch inside an isolated tree could never
    // earn its way out, so it would be silently discarded while the run says it
    // was applied. Isolation without a verdict is theater: write to the project
    // as before and let the badge say nothing was compiled.
    if (isolated && baselineGate.status === "skipped") {
      isolated = false;
      buildRoot = project.rootPath;
      baselineGate = await typecheckProject({ rootPath: buildRoot });
    }

    // A sandbox whose dependencies failed also cannot compile anything: saying
    // `skipped` there would hide why. The badge carries the real reason.
    const isolation = isolated
      ? { kind: "worktree" as const }
      : { kind: "none" as const, reason: sandbox.reason ?? "sin-compilador" };
    const baselineKeys = new Set((baselineGate.errors ?? []).map(diagnosticKey));

    /**
     * Where the patch lives while the gate judges it: the sandbox when there is
     * one, the project folder otherwise (the pre-isolation behaviour). The real
     * folder only receives bytes the compiler approved, or a revert.
     */
    const stagePatch = async (filePath: string, content: string) => {
      if (isolated) await writeInSandbox(sandbox, filePath, content);
      else await writeProjectFile(project.rootPath, filePath, content);
    };

    const result = await runSurgicalRepair({
      project,
      flow,
      files,
      model,
      groqApiKey,
      // What the flow offered before the run, so the router classifies the batch
      // on where each target was measured instead of guessing from a label.
      targetsAtStart: remainingTargets({
        steps: flow.steps,
        diagnostics: flow.diagnostics,
        files: fileSelectors(files),
      }),
      allowExternalProvider: project.allowExternalProvider === true,
      hooks: {
        // The patch lands in the sandbox first; the project folder only sees it
        // after the compile gate approves it (see `gatePatch`).
        applyPatchToDisk: ({ filePath, content }) => stagePatch(filePath, content),
        // `next dev` serves a file with a type error, so the flow alone cannot
        // tell a repair from a repo that no longer builds. The compiler verdict
        // travels with the patch and, when it fails, back to the model.
        gatePatch: async ({ filePath, content, before }) => {
          const gate = await typecheckProject({ rootPath: buildRoot });
          if (gate.status === "skipped") {
            // The compiler stopped answering (tsconfig or TypeScript vanished
            // between the baseline and now). There is no judge to earn a
            // promotion, and discarding the patch would read as success: it is
            // written to the project and the badge says it was not compiled.
            if (isolated) await writeProjectFile(project.rootPath, filePath, content);
            return {
              ok: true,
              status: "skipped",
              reason: gate.reason ?? "no-verificable",
              durationMs: gate.durationMs,
            };
          }
          // Only the errors this patch introduced reject it: a project that was
          // already uncompilable gets the repair it asked for, and the badge
          // says the truth about it.
          const introduced = introducedDiagnostics(gate.errors, baselineKeys);
          const accepted =
            gate.status === "ok" || (introduced.length === 0 && baselineGate.status === "failed");

          if (accepted) {
            // The patch earned its way out of the sandbox: now the project gets
            // it, and the real tree has the last word. It can hold local changes
            // and its own node_modules, so a patch that compiled there can still
            // break the build here (spec D3, the direction that matters).
            const outcome = isolated
              ? await promotePatch({
                  projectRoot: project.rootPath,
                  filePath,
                  content,
                  before,
                  compile: (rootPath) => typecheckProject({ rootPath }),
                  write: async (target, bytes) => {
                    await writeProjectFile(project.rootPath, target, bytes);
                  },
                  diagnosticKey,
                })
              : { promoted: true, verified: false, errors: undefined, durationMs: 0 };

            if (!outcome.promoted) {
              // Back in the sandbox too, so the next attempt compiles a clean tree.
              if (isolated) await stagePatch(filePath, before);
              return {
                ok: false,
                status: "failed",
                reason: "errores-en-el-proyecto",
                errors: outcome.errors,
                durationMs: gate.durationMs + outcome.durationMs,
              };
            }

            return {
              ok: true,
              status: gate.status === "ok" ? "ok" : "preexisting",
              durationMs: gate.durationMs + outcome.durationMs,
            };
          }

          // Rejected: the tree goes back to the previous bytes so the next
          // attempt compiles against a clean state.
          await stagePatch(filePath, before);
          return {
            ok: false,
            status: "failed",
            reason: gate.reason ?? "errores",
            errors: introduced.length > 0 ? introduced : gate.errors,
            durationMs: gate.durationMs,
          };
        },
        verify: async (workingFiles) => {
          const verification = await verifyFlow({
            flow,
            files: workingFiles,
            projectId: project.id,
            baseUrl: project.baseUrl,
            useFixtureRules: isFixtureProject(project.slug),
          });
          return {
            status: verification.status,
            engine: verification.engine,
            summary: verification.diagnostics.summary,
            durationMs: verification.durationMs,
            pending: remainingTargets({
              steps: verification.steps,
              diagnostics: verification.diagnostics,
              files: fileSelectors(workingFiles),
            }),
          };
        },
        // The verification persisted the flow again, but the route reads the
        // fresh steps from `updatedFlow` below: asking the database here would
        // read the steps from before the repair.
      },
    });

    // Every patch carries where it was tested before reaching the project:
    // a worktree when the project has a repo, `none` when it does not.
    const patches = result.patches.map((patch) => ({ ...patch, isolation }));

    // Persist any surgical patches directly into project_files
    for (const upd of result.updatedFiles) {
      const target = files.find((f) => f.id === upd.fileId);
      if (!target) continue;
      const newSelectors = extractStableSelectors(upd.newContent, target.route);
      await db
        .update(projectFiles)
        .set({
          content: upd.newContent,
          lineCount: upd.newContent.split("\n").length,
          estimatedTokens: estimateTokens(upd.newContent),
          extractedSelectors: newSelectors,
          isPatched: upd.newContent !== target.originalContent,
          updatedAt: new Date(),
        })
        .where(eq(projectFiles.id, upd.fileId));
    }

    // Re-evaluate the flow with whatever engine is available (0 AI tokens)
    const diffArg =
      typeof result.pixelDiffPercent === "number" && typeof result.changedPixels === "number"
        ? { pixelDiffPercent: result.pixelDiffPercent, changedPixels: result.changedPixels }
        : undefined;
    const freshFiles = await db
      .select()
      .from(projectFiles)
      .where(eq(projectFiles.projectId, project.id));
    const verified = await verifyFlow({
      flow,
      files: freshFiles,
      projectId: project.id,
      baseUrl: project.baseUrl,
      useFixtureRules: isFixtureProject(project.slug),
      diffInfo: diffArg,
      // A finding the patch resolved disappears from the new steps: ask for its
      // frame explicitly so the "after" half of the pair exists for every
      // finding the repair aimed at, not only for the ones that still fail.
      evidenceTargets,
    });

    // Putting the pre-repair frame back keeps the live pair meaning "the flow as
    // it was" while the run's own copy stays frozen.
    if (preserved) {
      for (const viewport of viewports) {
        try {
          await copyFile(frozenPath("inicio", viewport), livePath("inicio", viewport));
        } catch {
          // A viewport that had no frame has nothing to restore.
        }
      }
    }

    // The final verification just wrote the fresh frame over the current one.
    // Keep it as `despues` before any other run can overwrite it.
    await copyFindingPhase(project.id, flow.code, "despues");
    // And freeze the page frame too: this is what the patch produced, and it is
    // the only honest "después" for this run.
    for (const viewport of viewports) {
      try {
        await copyFile(livePath("fin", viewport), frozenPath("fin", viewport));
      } catch {
        // The verification may have covered only one viewport; the other falls
        // back to the live frame.
      }
    }

    // Claim the frozen pair only for the frames that really exist. A run with no
    // pre-repair frame must not dress the live (post-patch) one as its "antes".
    const frozenExists = async (phase: "inicio" | "fin") => {
      try {
        await access(frozenPath(phase, "mobile"));
        return true;
      } catch {
        return false;
      }
    };
    const beforeFrozen = await frozenExists("inicio");
    const afterFrozen = await frozenExists("fin");
    // A resolved finding disappears from the steps, but its frame was asked for
    // explicitly: the pair is only claimed for the files that really exist.
    const afterFiles = await listFindingFiles(project.id, flow.code, "despues");
    const capturedAfter = (target: { stepId: string; viewport: "desktop" | "mobile" }) =>
      afterFiles.has(findingFileName(flow.code, target.stepId, target.viewport, "despues"));
    const findingEvidence = [
      ...findingEvidenceFrom({
        targets: evidenceTargets,
        before: flow.steps,
        after: verified.steps,
        flowId: flow.id,
        afterCaptured: capturedAfter,
      }),
      // Audit findings never live in `steps`: they are paired against the
      // measured audit lists instead, absent meaning resolved.
      ...auditEvidenceFrom({
        targets: evidenceTargets,
        before: flow.diagnostics,
        after: verified.diagnostics,
        flowId: flow.id,
        afterCaptured: capturedAfter,
      }),
    ];

    const [updatedFlow] = await db
      .update(qaFlows)
      .set({
        status: verified.status,
        durationMs: verified.durationMs,
        steps: verified.steps,
        diagnostics: verified.diagnostics,
        estimatedRepairTokens: verified.estimatedRepairTokens,
        updatedAt: new Date(),
      })
      .where(eq(qaFlows.id, flow.id))
      .returning();

    // Update project overall status
    const allFlows = await db.select().from(qaFlows).where(eq(qaFlows.projectId, project.id));
    const hasRemaining = allFlows.some((f) => f.status !== "OK");
    await db
      .update(projects)
      .set({ status: hasRemaining ? "needs_repair" : "healthy" })
      .where(eq(projects.id, project.id));

    // Persist exact token audit & diff history
    // A patch that fixed some findings while others remain is not a failure:
    // the flow-level verdict stays ADVERTENCIA, so the run needs its own word.
    const resolvedTargets = findingEvidence.filter((item) => item.resolved).length;
    // What the flow offered before the run: with zero targets the agent cannot
    // patch anything, and calling that "failed" blames it for not working.
    const targetsAtStart = remainingTargets({
      steps: flow.steps,
      diagnostics: flow.diagnostics,
      files: fileSelectors(files),
    }).length;
    const repairStatus = repairStatusFor({
      flowStatus: verified.status,
      patches: patches.length,
      resolvedFindings: resolvedTargets,
      failingChecksBefore: failingChecks(flow.diagnostics),
      failingChecksAfter: failingChecks(verified.diagnostics),
      checksMeasured: verified.engine === "playwright",
      targetsAtStart,
      budgetExhausted: result.budgetExhausted === true,
    });
    const [savedRun] = await db
      .insert(repairRuns)
      .values({
        projectId: project.id,
        flowId: flow.id,
        flowCode: flow.code,
        flowName: flow.name,
        provider: result.provider,
        model: result.model,
        status: repairStatus,
        promptTokens: result.promptTokens,
        completionTokens: result.completionTokens,
        totalTokens: result.totalTokens,
        baselineRepoTokens: result.baselineRepoTokens,
        tokensSaved: result.tokensSaved,
        savingsPercent: result.savingsPercent,
        durationMs: result.durationMs,
        summary: result.summary,
        toolCalls: result.toolCalls,
        patches,
        verifiedBefore: result.verifiedBefore,
        verifiedAfter: verified.status,
        // The URLs are built here, not taken from the agent: its versions point
        // at the live files, which the next mapping overwrites. This run's pair
        // is frozen under `captureId` — and only claimed when the frozen file is
        // really there. Otherwise the panel would show the live frame, which is
        // the next mapping's page dressed as this run's evidence.
        beforeSnapshotUrl: beforeFrozen
          ? `/api/snapshots/${flow.id}/before.png?repair=${captureId}`
          : null,
        // A partial fix still produced an after frame: the verdict is about the
        // whole flow, the frame is evidence about this patch. Hiding it because
        // the flow stayed ADVERTENCIA left the repair panel with "pendiente".
        afterSnapshotUrl:
          repairStatus !== "failed" && verified.engine === "playwright" && afterFrozen
            ? `/api/snapshots/${flow.id}/after.png?repair=${captureId}`
            : null,
        // The measured frame difference wins over the agent's synthetic one: the
        // pair on screen is the real one, so the number next to it must be too.
        pixelDiffPercent:
          repairStatus !== "failed" && verified.engine === "playwright"
            ? verified.diagnostics.visualEvidence?.pixelDiffPercent ?? result.pixelDiffPercent ?? null
            : null,
      })
      .returning();

    // Stage 4: the probe that motivated the repair, measured again on the
    // persisted flow. Matching is by step id, so a reordered budget does not
    // break the comparison.
    const probeRecheck = recheckProbe(targetProbe(flow.steps), updatedFlow.steps);
    // Persist it with the flow: the repair history cannot hold it, and the panel
    // has to survive a refresh instead of depending on the request that ran it.
    let finalFlow = updatedFlow;
    if (probeRecheck || findingEvidence.length > 0) {
      const [stored] = await db
        .update(qaFlows)
        .set({
          diagnostics: {
            ...updatedFlow.diagnostics,
            ...(probeRecheck ? { probeRecheck } : {}),
            ...(findingEvidence.length > 0 ? { findingEvidence } : {}),
          },
        })
        .where(eq(qaFlows.id, flow.id))
        .returning();
      finalFlow = stored ?? updatedFlow;
    }

    return NextResponse.json({
      repair: savedRun,
      flow: finalFlow,
      fallbackNote: result.fallbackNote ?? null,
      verifiedBy: verified.engine,
      verifiedAfter: verified.status,
      probeRecheck,
      findingEvidence,
      fallbackVerificationReason: verified.fallbackReason ?? null,
    });
  } catch (error) {
    console.error("POST /api/repairs/run error:", error);
    return NextResponse.json(
      { error: "Error ejecutando el agente reparador de Capa 3." },
      { status: 500 }
    );
  } finally {
    if (lockedProjectId !== null) endRepair(lockedProjectId);
  }
}

/**
 * Copies every current crop of a flow to its `-antes` or `-despues` sibling.
 * Already-suffixed files are skipped so running a repair twice does not build
 * `-antes-antes`. A missing folder is not an error: discovery may have produced
 * no findings at all.
 */
async function copyFindingPhase(
  projectId: number,
  flowCode: string,
  phase: "antes" | "despues"
): Promise<void> {
  const directory = findingsDirectory(projectId);
  let entries: string[];
  try {
    entries = await readdir(directory);
  } catch {
    return;
  }
  const prefix = `${flowCode.toLowerCase()}-`;
  for (const name of entries) {
    if (!name.startsWith(prefix) || !name.endsWith(".png")) continue;
    if (name.endsWith("-antes.png") || name.endsWith("-despues.png")) continue;
    const target = path.join(directory, `${name.slice(0, -4)}-${phase}.png`);
    await copyFile(path.join(directory, name), target).catch(() => undefined);
  }
}

/** File names on disk for one phase of a flow's findings. */
async function listFindingFiles(
  projectId: number,
  flowCode: string,
  phase: "antes" | "despues"
): Promise<Set<string>> {
  try {
    const entries = await readdir(findingsDirectory(projectId));
    const prefix = `${flowCode.toLowerCase()}-`;
    return new Set(entries.filter((name) => name.startsWith(prefix) && name.endsWith(`-${phase}.png`)));
  } catch {
    return new Set();
  }
}
