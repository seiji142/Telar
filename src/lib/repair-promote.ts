/**
 * Promotion: the sandbox is a first filter, not a proof about the real tree.
 *
 * The sandbox runs from `HEAD` plus the involved files (spec D3), while the
 * project may hold local changes elsewhere and its own `node_modules`. A patch
 * can compile there and still introduce an error here. Copying it blind would
 * hand the developer a broken tree while the panel says `ok`, so the real
 * project compiles again after the copy and the file goes back if the patch
 * added an error. That is the invariant the compile gate already bought; the
 * sandbox only moves the common case off the real folder.
 */

/** Narrow view of `project-typecheck.ts` so this stays testable with plain node. */
export interface CompileResult {
  status: "ok" | "failed" | "skipped";
  reason?: string;
  errors?: string[];
  durationMs: number;
}

export type Compile = (rootPath: string) => Promise<CompileResult>;

export interface PromoteInput {
  projectRoot: string;
  filePath: string;
  content: string;
  /** The bytes to put back when the project rejects the patch. */
  before: string;
  compile: Compile;
  write: (filePath: string, content: string) => Promise<void>;
  diagnosticKey: (line: string) => string;
}

export interface PromoteOutcome {
  /** False means the project rejected the patch and the file was restored. */
  promoted: boolean;
  /** Errors this patch added to the real project, when it did. */
  errors?: string[];
  /** True when the project was compiled after the copy and answered. */
  verified: boolean;
  durationMs: number;
}

/** Accepts only the errors the patch introduced, same rule as the sandbox gate. */
function introduced(errors: string[] | undefined, baseline: Set<string>, key: (line: string) => string): string[] {
  return (errors ?? []).filter((line) => !baseline.has(key(line)));
}

/**
 * Copies the patch to the project and keeps it only if the project still
 * compiles (or already did not, without adding an error). Without a compiler in
 * the project the patch is written and `verified` says nobody checked it.
 */
export async function promotePatch(input: PromoteInput): Promise<PromoteOutcome> {
  const baseline = await input.compile(input.projectRoot);

  // No compiler in the real tree either: the panel already says the patch was
  // not compiled (`skipped`), so writing it is the same behaviour as before.
  if (baseline.status === "skipped") {
    await input.write(input.filePath, input.content);
    return { promoted: true, verified: false, durationMs: baseline.durationMs };
  }

  await input.write(input.filePath, input.content);
  const after = await input.compile(input.projectRoot);
  const durationMs = baseline.durationMs + after.durationMs;

  if (after.status === "skipped") {
    // The compiler vanished between the baseline and now: no verdict, and the
    // badge will say it. Taking the patch back would discard a real fix.
    return { promoted: true, verified: false, durationMs };
  }

  const added = introduced(after.errors, new Set((baseline.errors ?? []).map(input.diagnosticKey)), input.diagnosticKey);
  const accepted = after.status === "ok" || (added.length === 0 && baseline.status === "failed");
  if (accepted) return { promoted: true, verified: true, durationMs };

  await input.write(input.filePath, input.before);
  return { promoted: false, errors: added, verified: true, durationMs };
}
