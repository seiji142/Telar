import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import path from "node:path";

/** Verdict of the compile gate that runs before a patch is accepted. */
export type TypecheckStatus = "ok" | "failed" | "skipped";

export interface TypecheckResult {
  status: TypecheckStatus;
  /**
   * Why the gate did not approve: `sin-tsconfig`, `sin-typescript-instalado`,
   * `timeout` or `sin-diagnostico`. Absent only when status is "ok".
   */
  reason?: string;
  /** Compiler diagnostics, one line each, already trimmed for a prompt budget. */
  errors?: string[];
  durationMs: number;
}

export interface TypecheckRunnerInput {
  /** Working directory of the compiler: the audited project root. */
  cwd: string;
  /** Absolute path of the compiler script to run with `node`. */
  script: string;
  args: string[];
  timeoutMs: number;
}

export type TypecheckRunner = (
  input: TypecheckRunnerInput
) => Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }>;

export interface TypecheckInput {
  /** Root of the audited project. Never Telar's own folder. */
  rootPath: string;
  /** Hard cap. A gate that never answered did not approve anything. */
  timeoutMs?: number;
  /** Injection seam: unit tests never spawn a real process. */
  runner?: TypecheckRunner;
}

const DEFAULT_TIMEOUT_MS = 120_000;
/** The turn budget is shared with the prompt and the patch, so both are capped. */
const MAX_ERRORS = 8;
const MAX_ERROR_CHARS = 1200;
/** tsc --pretty false prints one line per diagnostic: path(line,col): error TSxxxx: message. */
const DIAGNOSTIC = /^(.+?)\((\d+),(\d+)\):\s+error\s+TS(\d+):\s+(.*)$/;

/**
 * Runs `tsc --noEmit` with the audited project's own compiler and config.
 * The compiler is resolved from the project's node_modules on purpose: Telar's
 * TypeScript would resolve the patched file against the wrong types and report
 * phantom errors. No `npx`: it can reach the network on a project without
 * TypeScript installed, which is not the user's problem to debug mid-repair.
 */
export async function typecheckProject(input: TypecheckInput): Promise<TypecheckResult> {
  const startedAt = Date.now();
  const root = path.resolve(input.rootPath);
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  if (!(await isFile(path.join(root, "tsconfig.json")))) {
    return { status: "skipped", reason: "sin-tsconfig", durationMs: Date.now() - startedAt };
  }

  const script = await resolveLocalTsc(root);
  if (!script) {
    return { status: "skipped", reason: "sin-typescript-instalado", durationMs: Date.now() - startedAt };
  }

  const runner = input.runner ?? defaultRunner;
  const run = await runner({
    cwd: root,
    script,
    args: ["--noEmit", "--pretty", "false"],
    timeoutMs,
  });
  const durationMs = Date.now() - startedAt;
  const output = `${run.stdout}\n${run.stderr}`;

  if (run.timedOut) {
    return { status: "failed", reason: "timeout", errors: trimErrors(parseDiagnostics(output, root)), durationMs };
  }

  if (run.code === 0) {
    return { status: "ok", durationMs };
  }

  const errors = trimErrors(parseDiagnostics(output, root));
  if (errors.length === 0) {
    // A config error or a killed child leaves no parsable diagnostic: say that
    // instead of approving, and keep a short excerpt so the panel is not mute.
    return {
      status: "failed",
      reason: "sin-diagnostico",
      errors: firstLine(output).slice(0, 400) ? [firstLine(output).slice(0, 400)] : undefined,
      durationMs,
    };
  }

  return { status: "failed", reason: "errores", errors, durationMs };
}

/** The project's own compiler entry point, never Telar's. */
async function resolveLocalTsc(root: string): Promise<string | null> {
  const candidates = [
    path.join(root, "node_modules", "typescript", "lib", "tsc.js"),
    path.join(root, "node_modules", "typescript", "bin", "tsc"),
  ];
  for (const candidate of candidates) {
    if (await isFile(candidate)) return candidate;
  }
  return null;
}

async function isFile(target: string): Promise<boolean> {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

/**
 * One diagnostic per line, paths relative to the audited root. tsc already
 * prints them relative to its cwd; an absolute path is normalised so the panel
 * never leaks the machine's folder layout.
 */
export function parseDiagnostics(output: string, rootPath: string): string[] {
  const root = path.resolve(rootPath);
  const found: string[] = [];
  for (const raw of output.split(/\r?\n/)) {
    const match = DIAGNOSTIC.exec(raw.trim());
    if (!match) continue;
    const [, file, line, column, code, message] = match;
    const shown = (path.isAbsolute(file) ? path.relative(root, file) : file).replace(/\\/g, "/");
    found.push(`${shown}:${line}:${column} error TS${code}: ${message.trim()}`);
  }
  return found;
}

/**
 * Diagnostic identity without line or column: a patch that shifts a line is not
 * a new error, and a project that already did not compile must not have every
 * patch rejected for it.
 */
export function diagnosticKey(entry: string): string {
  const match = /^(.*?):\d+:\d+ (error TS\d+: .*)$/.exec(entry);
  return match ? `${match[1]} ${match[2]}` : entry;
}

/** Errors this patch introduced, compared by identity against the baseline. */
export function introducedDiagnostics(errors: string[] | undefined, baselineKeys: Set<string>): string[] {
  return (errors ?? []).filter((entry) => !baselineKeys.has(diagnosticKey(entry)));
}

/** Caps the count and the size: the model gets the shape of the break, not a dump. */function trimErrors(errors: string[]): string[] {
  const kept = errors.slice(0, MAX_ERRORS);
  const trimmed: string[] = [];
  let budget = MAX_ERROR_CHARS;
  for (const entry of kept) {
    if (budget <= 0) break;
    const slice = entry.length <= budget ? entry : `${entry.slice(0, Math.max(budget - 1, 0))}…`;
    trimmed.push(slice);
    budget -= slice.length;
  }
  return trimmed;
}

function firstLine(output: string): string {
  return output.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? "";
}

/**
 * `execFile` without a shell: the command is fixed, the cwd is the audited
 * root and the only variable is the project's own config.
 */
const defaultRunner: TypecheckRunner = ({ cwd, script, args, timeoutMs }) =>
  new Promise((resolve) => {
    execFile(
      process.execPath,
      [script, ...args],
      { cwd, timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024, encoding: "utf8" },
      (error, stdout, stderr) => {
        const code = typeof error?.code === "number" ? error.code : error ? null : 0;
        resolve({
          code,
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? ""),
          timedOut: Boolean(error?.killed),
        });
      }
    );
  });
