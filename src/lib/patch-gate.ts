/**
 * Compile gate plumbing shared by the repair agent and the repair route.
 *
 * It lives in its own module, without `@/` imports, so the behaviour that
 * decides whether a patch survives can be tested with plain `node --test`.
 */

/** Verdict stored with a patch that reached disk and was accepted. */
export interface PatchGate {
  /**
   * `ok`: the project compiles. `preexisting`: it compiled before the patch and
   * still does not, but the patch added no new error. `skipped`: the project
   * could not be compiled at all.
   */
  status: "ok" | "preexisting" | "skipped";
  /** Why the gate did not fully verify: `sin-tsconfig`, `sin-typescript-instalado`. */
  reason?: string;
  durationMs: number;
}

/**
 * Verdict of the compile gate. `skipped` and `preexisting` still accept the
 * patch — the caller could not prove it compiles, which is not the same as a
 * broken patch — but the panel must say which of the three it was.
 */
export type PatchGateVerdict =
  | { ok: true; status: "ok" | "preexisting" | "skipped"; reason?: string; durationMs: number }
  | { ok: false; status: "failed"; reason: string; errors?: string[]; durationMs: number };

/** The two side effects the gate needs from its caller. */
export interface PatchGateHooks {
  applyPatchToDisk?: (patch: { filePath: string; content: string }) => Promise<void>;
  /**
   * Compiles the patched project. A failure means the patch did not land: the
   * previous bytes go back and the errors travel to the model so it can fix
   * its own patch.
   */
  gatePatch?: (patch: { filePath: string; content: string; before: string }) => Promise<PatchGateVerdict>;
}

/** Puts the previous bytes back after a patch the gate rejected. */
async function restoreRejectedPatch(
  hooks: PatchGateHooks | undefined,
  filePath: string,
  beforeContent: string
): Promise<boolean> {
  if (!hooks?.applyPatchToDisk) return false;
  try {
    await hooks.applyPatchToDisk({ filePath, content: beforeContent });
    return true;
  } catch {
    return false;
  }
}

/**
 * Runs the compile gate for a patch that already reached disk. A failure puts
 * the previous bytes back before anyone re-runs the flow: `next dev` would
 * happily serve the broken file and report a green verdict on it.
 */
export async function gatePatchOnDisk(
  hooks: PatchGateHooks | undefined,
  patch: { filePath: string; content: string; before: string }
): Promise<{ gate?: PatchGate; failure?: GateFailure }> {
  if (!hooks?.gatePatch) return {};
  const verdict = await hooks.gatePatch(patch);
  if (verdict.ok) {
    return { gate: { status: verdict.status, reason: verdict.reason, durationMs: verdict.durationMs } };
  }
  const restored = await restoreRejectedPatch(hooks, patch.filePath, patch.before);
  return {
    failure: { reason: verdict.reason, errors: verdict.errors, restored, durationMs: verdict.durationMs },
  };
}

export interface GateFailure {
  reason: string;
  errors?: string[];
  /** False means the file is still patched on disk and a human must look. */
  restored: boolean;
  durationMs: number;
}

/** One line for the run history and the model, never a dump of the whole build. */
export function describeGateFailure(filePath: string, failure: GateFailure): string {
  const first = failure.errors?.[0] ?? failure.reason;
  return (
    `No compila en ${filePath}: ${first}` +
    (failure.restored ? "" : " (no se pudo restaurar el archivo anterior)")
  );
}
