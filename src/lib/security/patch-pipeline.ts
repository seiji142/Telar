import type {
  SecurityFindingRecord,
  SecurityPatch,
  SecurityPatchGate,
  SecurityPatchTokens,
} from "../../db/schema.ts";
import { diagnosticKey, introducedDiagnostics, typecheckProject } from "../project-typecheck.ts";
import { promotePatch } from "../repair-promote.ts";
import { writeProjectFile } from "../project-writer.ts";
import {
  defaultWorktreesRoot,
  ensureSandbox,
  sandboxPathFor,
  seedSandbox,
  writeInSandbox,
  type Sandbox,
} from "../repair-sandbox.ts";
import {
  generateSecurityPatch,
  redactSecretsInText,
  type GeneratedSecurityPatch,
} from "./patch.ts";

export interface PatchPipelineDeps {
  ensureSandbox: typeof ensureSandbox;
  seedSandbox: typeof seedSandbox;
  writeInSandbox: typeof writeInSandbox;
  typecheckProject: typeof typecheckProject;
  writeProjectFile: typeof writeProjectFile;
}

export const DEFAULT_PATCH_PIPELINE_DEPS: PatchPipelineDeps = {
  ensureSandbox,
  seedSandbox,
  writeInSandbox,
  typecheckProject,
  writeProjectFile,
};

export interface ProposeSecurityPatchInput {
  project: { id: number; rootPath: string };
  finding: Pick<
    SecurityFindingRecord,
    "kind" | "title" | "rationale" | "remediation" | "filePath" | "line" | "evidence"
  >;
  file: { filePath: string; content: string };
  sandboxRoot?: string;
  groqApiKey?: string;
  fetchImpl?: typeof fetch;
  deps?: Partial<PatchPipelineDeps>;
}

export interface ProposeSecurityPatchResult {
  ok: boolean;
  status: "proposed" | "failed";
  provider: string;
  model: string;
  tokens: SecurityPatchTokens;
  gate: SecurityPatchGate;
  patches: SecurityPatch[];
  diff: string;
  summary: string;
}

function failedProposal(
  provider: string,
  model: string,
  tokens: SecurityPatchTokens,
  reason: string,
  gateStatus: SecurityPatchGate["status"] = "skipped",
  errors?: string[]
): ProposeSecurityPatchResult {
  return {
    ok: false,
    status: "failed",
    provider,
    model,
    tokens,
    gate: { status: gateStatus, reason, errors, durationMs: 0 },
    patches: [],
    diff: "",
    summary: `No se pudo proponer el parche: ${reason}`,
  };
}

/**
 * Proposes a security patch in the project's isolated worktree, compiles it
 * with the audited project's own tsc, and returns the diff/gate. The real
 * project folder is never written here.
 */
export async function proposeSecurityPatch(
  input: ProposeSecurityPatchInput
): Promise<ProposeSecurityPatchResult> {
  const deps: PatchPipelineDeps = { ...DEFAULT_PATCH_PIPELINE_DEPS, ...input.deps };
  if (!input.finding.filePath || !input.finding.line) {
    return failedProposal("security-local", "deterministic", {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
    }, "El hallazgo no tiene archivo:línea resoluble.");
  }
  if (input.file.filePath !== input.finding.filePath) {
    return failedProposal("security-local", "deterministic", {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
    }, "El archivo indexado no coincide con el archivo del hallazgo.");
  }

  const generated: GeneratedSecurityPatch = await generateSecurityPatch({
    finding: input.finding,
    filePath: input.file.filePath,
    content: input.file.content,
    groqApiKey: input.groqApiKey,
    fetchImpl: input.fetchImpl,
  });
  if (!generated.candidate) {
    return failedProposal(
      generated.provider,
      generated.model,
      generated.tokens,
      generated.failureReason ?? "No hay parche disponible para este hallazgo."
    );
  }
  const candidate = generated.candidate;

  const sandbox: Sandbox = await deps.ensureSandbox({
    projectRoot: input.project.rootPath,
    sandboxRoot: input.sandboxRoot ?? sandboxPathFor(defaultWorktreesRoot(), input.project.id),
  });
  if (sandbox.kind !== "worktree" || !sandbox.ready) {
    return failedProposal(
      generated.provider,
      generated.model,
      generated.tokens,
      `Sin aislamiento utilizable en worktree (${sandbox.reason ?? "dependencias-no-disponibles"}). La carpeta real no se tocó.`,
      "skipped"
    );
  }

  try {
    await deps.seedSandbox(sandbox, [{ filePath: input.file.filePath, content: input.file.content }]);
    const baseline = await deps.typecheckProject({ rootPath: sandbox.root });
    if (baseline.status === "skipped") {
      return failedProposal(
        generated.provider,
        generated.model,
        generated.tokens,
        `Gate tsc no verificable: ${baseline.reason ?? "sin-compilador"}.`,
        "skipped"
      );
    }
    await deps.writeInSandbox(sandbox, input.file.filePath, candidate.afterContent);
    const after = await deps.typecheckProject({ rootPath: sandbox.root });
    if (after.status === "skipped") {
      await deps.writeInSandbox(sandbox, input.file.filePath, candidate.beforeContent).catch(() => undefined);
      return failedProposal(
        generated.provider,
        generated.model,
        generated.tokens,
        `Gate tsc no verificable tras el parche: ${after.reason ?? "sin-compilador"}.`,
        "skipped"
      );
    }

    let accepted = after.status === "ok";
    let errors: string[] | undefined;
    if (after.status === "failed") {
      const baselineKeys = new Set((baseline.errors ?? []).map(diagnosticKey));
      const introduced = baseline.status === "failed" ? introducedDiagnostics(after.errors, baselineKeys) : after.errors ?? [];
      if (baseline.status === "failed" && introduced.length === 0) {
        accepted = true;
      } else {
        errors = introduced;
      }
    }
    if (!accepted) {
      await deps.writeInSandbox(sandbox, input.file.filePath, candidate.beforeContent).catch(() => undefined);
      const gate: SecurityPatchGate = {
        status: "failed",
        reason: after.reason ?? "errores",
        errors,
        baselineStatus: baseline.status,
        durationMs: baseline.durationMs + after.durationMs,
      };
      return {
        ok: false,
        status: "failed",
        provider: generated.provider,
        model: generated.model,
        tokens: generated.tokens,
        gate,
        patches: [],
        diff: candidate.diff,
        summary: `El parche no compila en el worktree: ${errors?.[0] ?? gate.reason ?? "error de tsc"}. La carpeta real no se tocó.`,
      };
    }

    const gate: SecurityPatchGate = {
      status: after.status === "ok" ? "ok" : "preexisting",
      baselineStatus: baseline.status,
      durationMs: baseline.durationMs + after.durationMs,
    };
    const patch: SecurityPatch = {
      filePath: input.file.filePath,
      searchBlock: candidate.secretInvolved
        ? redactSecretsInText(candidate.searchBlock)
        : candidate.searchBlock,
      replaceBlock: candidate.secretInvolved
        ? redactSecretsInText(candidate.replaceBlock)
        : candidate.replaceBlock,
      beforeContent: candidate.beforeContent,
      afterContent: candidate.afterContent,
      linesAdded: candidate.linesAdded,
      linesRemoved: candidate.linesRemoved,
      explanation: candidate.explanation,
      gate,
    };
    return {
      ok: true,
      status: "proposed",
      provider: generated.provider,
      model: generated.model,
      tokens: generated.tokens,
      gate,
      patches: [patch],
      diff: candidate.diff,
      summary: `${candidate.explanation} Gate tsc ${gate.status} en worktree aislado; la carpeta real no fue modificada.`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return failedProposal(
      generated.provider,
      generated.model,
      generated.tokens,
      `Error preparando el worktree: ${message.slice(0, 200)}. La carpeta real no se tocó.`
    );
  }
}

export interface ApplySecurityPatchInput {
  projectRoot: string;
  patch: SecurityPatch;
  deps?: Partial<Pick<PatchPipelineDeps, "typecheckProject" | "writeProjectFile">>;
}

export interface ApplySecurityPatchResult {
  ok: boolean;
  gate: SecurityPatchGate;
  summary: string;
}

/**
 * Promotes one proposed patch to the real project only after the real project
 * compiles before and after the write. PromotePatch restores the previous
 * bytes if the patch adds a type error.
 */
export async function applySecurityPatchToDisk(
  input: ApplySecurityPatchInput
): Promise<ApplySecurityPatchResult> {
  const deps = { ...DEFAULT_PATCH_PIPELINE_DEPS, ...input.deps };
  let outcome;
  try {
    outcome = await promotePatch({
      projectRoot: input.projectRoot,
      filePath: input.patch.filePath,
      content: input.patch.afterContent,
      before: input.patch.beforeContent,
      compile: (rootPath) => deps.typecheckProject({ rootPath }),
      write: async (filePath, content) => {
        await deps.writeProjectFile(input.projectRoot, filePath, content);
      },
      diagnosticKey,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    let restored = true;
    try {
      await deps.writeProjectFile(input.projectRoot, input.patch.filePath, input.patch.beforeContent);
    } catch {
      restored = false;
    }
    return {
      ok: false,
      gate: { status: "failed", reason: restored ? "write-error" : "restore-error", durationMs: 0 },
      summary: restored
        ? `No se pudo escribir el parche en la carpeta real: ${message.slice(0, 180)}. Se restauró el archivo anterior.`
        : `No se pudo escribir el parche en la carpeta real y tampoco se pudo restaurar ${input.patch.filePath}; revisá el archivo manualmente.`,
    };
  }

  if (!outcome.verified) {
    // No compiler in the real tree: promotePatch already wrote the file. Put
    // the previous bytes back because a security promotion needs a green gate.
    let restored = true;
    try {
      await deps.writeProjectFile(input.projectRoot, input.patch.filePath, input.patch.beforeContent);
    } catch {
      restored = false;
    }
    return {
      ok: false,
      gate: { status: "skipped", reason: restored ? "sin-compilador" : "restore-error", durationMs: outcome.durationMs },
      summary: restored
        ? "Gate tsc no verificable en la carpeta real: se revirtió el archivo."
        : `Gate tsc no verificable y no se pudo restaurar ${input.patch.filePath}; revisá el archivo manualmente.`,
    };
  }
  if (!outcome.promoted) {
    return {
      ok: false,
      gate: {
        status: "failed",
        reason: "errores-en-el-proyecto",
        errors: outcome.errors,
        durationMs: outcome.durationMs,
      },
      summary: `El proyecto real rechazó el parche en tsc: ${outcome.errors?.[0] ?? "error de compilación"}.`,
    };
  }
  return {
    ok: true,
    gate: { status: "ok", durationMs: outcome.durationMs },
    summary: "Parche aplicado y compilado en la carpeta real.",
  };
}
