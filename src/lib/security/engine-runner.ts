import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import path from "node:path";
import { expectedVersionLabel, type SecurityEngineDescriptor } from "./engine-catalog.ts";

export type EngineEnv = Record<string, string | undefined>;

export interface EngineRunInput {
  executable: string;
  args: string[];
  cwd: string;
  timeoutMs: number;
  outputLimitBytes: number;
  env?: EngineEnv;
}

export interface EngineRunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  truncated: boolean;
  error?: string;
}

export type EngineRunner = (input: EngineRunInput) => Promise<EngineRunResult>;

export interface EngineHost {
  env: EngineEnv;
  nodeExecutable: string;
  cwd: string;
  fileExists(filePath: string): boolean;
}

export function createDefaultHost(
  env: EngineEnv = process.env,
  cwd: string = process.cwd()
): EngineHost {
  return {
    env,
    nodeExecutable: process.execPath,
    cwd,
    fileExists(filePath: string): boolean {
      try {
        return statSync(filePath).isFile();
      } catch {
        return false;
      }
    },
  };
}

/**
 * Minimal child environment: only OS/tooling variables needed to start a
 * process, never Telar credentials, API keys, database URLs or user secrets.
 */
const ALLOWED_ENV_KEYS = new Set([
  "path",
  "pathext",
  "systemroot",
  "comspec",
  "temp",
  "tmp",
  "tmpdir",
  "home",
  "userprofile",
  "appdata",
  "localappdata",
  "lang",
  "lc_all",
  "lc_ctype",
  "windir",
  "programfiles",
  "programfiles(x86)",
  "programdata",
  "pythonutf8",
  "pythonioencoding",
  "no_color",
]);

export function minimalEngineEnv(source: EngineEnv = process.env): EngineEnv {
  const result: EngineEnv = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined || value === null) continue;
    if (!ALLOWED_ENV_KEYS.has(key.toLowerCase())) continue;
    result[key] = String(value);
  }
  return result;
}

export interface ResolvedEngineCommand {
  ok: true;
  command: string;
  argsPrefix: string[];
  binaryPath: string;
}

export interface EngineResolutionFailure {
  ok: false;
  reasonCode: "not-installed";
  reason: string;
}

export type EngineResolution = ResolvedEngineCommand | EngineResolutionFailure;

function commandForPath(filePath: string, host: EngineHost): ResolvedEngineCommand {
  const absolute = path.resolve(host.cwd, filePath);
  if (/\.(?:js|mjs|cjs)$/i.test(absolute)) {
    return { ok: true, command: host.nodeExecutable, argsPrefix: [absolute], binaryPath: absolute };
  }
  return { ok: true, command: absolute, argsPrefix: [], binaryPath: absolute };
}

export function resolveEngineCommand(
  descriptor: SecurityEngineDescriptor,
  host: EngineHost = createDefaultHost()
): EngineResolution {
  const override = (host.env[descriptor.envPath] ?? "").trim();
  if (override) {
    if (host.fileExists(path.resolve(host.cwd, override))) {
      return commandForPath(override, host);
    }
    return {
      ok: false,
      reasonCode: "not-installed",
      reason: `${descriptor.envPath} apunta a un binario inexistente para ${descriptor.label}.`,
    };
  }

  if (descriptor.id === "npm-audit") {
    const candidates: string[] = [];
    const nodeDir = path.dirname(host.nodeExecutable);
    candidates.push(path.join(nodeDir, "node_modules", "npm", "bin", "npm-cli.js"));
    candidates.push(path.join(nodeDir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"));
    const npmExec = (host.env.npm_execpath ?? "").trim();
    if (npmExec && /(?:^|[\\/])npm-cli\.js$/i.test(npmExec)) candidates.push(npmExec);
    for (const candidate of candidates) {
      const absolute = path.resolve(candidate);
      if (host.fileExists(absolute)) {
        return { ok: true, command: host.nodeExecutable, argsPrefix: [absolute], binaryPath: absolute };
      }
    }
    return {
      ok: false,
      reasonCode: "not-installed",
      reason: "No se encontró npm-cli.js del Node actual; npm audit no está disponible.",
    };
  }

  const pathValue = host.env.PATH ?? host.env.Path ?? host.env.path ?? "";
  const dirs = pathValue.split(path.delimiter).map((entry) => entry.trim()).filter(Boolean);
  const isWindows = process.platform === "win32";
  const extensions = isWindows
    ? (host.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)
    : [""];
  for (const dir of dirs) {
    const base = path.resolve(host.cwd, dir, descriptor.binary);
    const candidates = [base];
    if (isWindows && !path.extname(descriptor.binary)) {
      for (const extension of extensions) {
        candidates.push(`${base}${extension}`);
      }
    }
    for (const candidate of candidates) {
      if (host.fileExists(candidate)) return commandForPath(candidate, host);
    }
  }
  return {
    ok: false,
    reasonCode: "not-installed",
    reason: `No se encontró ${descriptor.binary} en ${descriptor.envPath} ni en PATH.`,
  };
}

export interface EngineProbeSuccess extends ResolvedEngineCommand {
  expectedVersion: string;
  detectedVersion: string;
}

export interface EngineProbeFailure {
  ok: false;
  status: "skipped";
  reasonCode: "not-installed" | "version-mismatch" | "version-unreadable" | "version-timeout" | "version-run-failed";
  reason: string;
  detectedVersion?: string;
}

export type EngineProbeResult = EngineProbeSuccess | EngineProbeFailure;

function appendBounded(
  current: Buffer,
  chunk: Buffer,
  limit: number
): { buffer: Buffer; overflow: boolean } {
  if (current.length >= limit) return { buffer: current, overflow: chunk.length > 0 };
  const remaining = limit - current.length;
  if (chunk.length <= remaining) {
    return { buffer: Buffer.concat([current, chunk]), overflow: false };
  }
  return {
    buffer: Buffer.concat([current, chunk.subarray(0, remaining)]),
    overflow: true,
  };
}

function killEngineTree(child: ReturnType<typeof spawn>): void {
  const pid = child.pid;
  if (!pid) return;
  if (process.platform === "win32") {
    const taskkill = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe");
    try {
      const killer: ReturnType<typeof spawn> = spawn(taskkill, ["/pid", String(pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
        shell: false,
        env: minimalEngineEnv(process.env) as NodeJS.ProcessEnv,
      });
      killer.on("error", () => undefined);
    } catch {
      // Fall back to killing the direct child below.
    }
  } else {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // process group may already be gone; direct kill follows.
    }
  }
  try {
    child.kill("SIGKILL");
  } catch {
    // already exited
  }
}

/**
 * Direct spawn without a shell. Arguments always travel as an array; output is
 * bounded, timeouts kill the whole process tree and a hard fallback settles
 * the promise even if a grandchild keeps the pipes open.
 */
export function runEngineProcess(input: EngineRunInput): Promise<EngineRunResult> {
  return new Promise((resolve) => {
    let stdout: Buffer<ArrayBufferLike> = Buffer.alloc(0);
    let stderr: Buffer<ArrayBufferLike> = Buffer.alloc(0);
    let truncated = false;
    let timedOut = false;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let hardTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (result: EngineRunResult) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (hardTimer) clearTimeout(hardTimer);
      resolve(result);
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(input.executable, input.args, {
        cwd: input.cwd,
        env: (input.env ?? minimalEngineEnv(process.env)) as NodeJS.ProcessEnv,
        shell: false,
        windowsHide: true,
        detached: process.platform !== "win32",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      resolve({
        code: null,
        stdout: "",
        stderr: "",
        timedOut: false,
        truncated: false,
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    }

    const terminate = () => {
      killEngineTree(child);
      if (!hardTimer) {
        hardTimer = setTimeout(() => {
          finish({
            code: null,
            stdout: stdout.toString("utf8"),
            stderr: stderr.toString("utf8"),
            timedOut,
            truncated,
            ...(timedOut ? { error: "timeout" } : truncated ? { error: "output-limit" } : {}),
          });
        }, 1_200);
      }
    };

    timer = setTimeout(() => {
      timedOut = true;
      terminate();
    }, Math.max(1, input.timeoutMs));

    child.stdout?.on("data", (chunk: Buffer) => {
      const next = appendBounded(stdout, Buffer.from(chunk), input.outputLimitBytes);
      stdout = next.buffer;
      if (next.overflow && !truncated) {
        truncated = true;
        terminate();
      }
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      const next = appendBounded(stderr, Buffer.from(chunk), input.outputLimitBytes);
      stderr = next.buffer;
      if (next.overflow && !truncated) {
        truncated = true;
        terminate();
      }
    });
    child.on("error", (error: Error) => {
      finish({
        code: null,
        stdout: stdout.toString("utf8"),
        stderr: stderr.toString("utf8"),
        timedOut,
        truncated,
        error: error.message,
      });
    });
    child.on("close", (code: number | null) => {
      finish({
        code,
        stdout: stdout.toString("utf8"),
        stderr: stderr.toString("utf8"),
        timedOut,
        truncated,
      });
    });
  });
}

export const defaultEngineRunner: EngineRunner = runEngineProcess;

export interface EngineProbeOptions {
  host?: EngineHost;
  runner?: EngineRunner;
}

export async function probeEngine(
  descriptor: SecurityEngineDescriptor,
  options: EngineProbeOptions = {}
): Promise<EngineProbeResult> {
  const host = options.host ?? createDefaultHost();
  const runner = options.runner ?? defaultEngineRunner;
  const resolved = resolveEngineCommand(descriptor, host);
  if (!resolved.ok) {
    return { ok: false, status: "skipped", reasonCode: resolved.reasonCode, reason: resolved.reason };
  }

  const result = await runner({
    executable: resolved.command,
    args: [...resolved.argsPrefix, ...descriptor.versionArgs],
    cwd: host.cwd,
    timeoutMs: 15_000,
    outputLimitBytes: 64 * 1024,
    env: minimalEngineEnv(host.env),
  });

  if (result.timedOut) {
    return {
      ok: false,
      status: "skipped",
      reasonCode: "version-timeout",
      reason: `El chequeo de versión de ${descriptor.label} superó el timeout.`,
    };
  }
  if (result.error || result.truncated || result.code === null || result.code !== 0) {
    return {
      ok: false,
      status: "skipped",
      reasonCode: "version-run-failed",
      reason: `No se pudo obtener la versión de ${descriptor.label}.`,
    };
  }
  const output = `${result.stdout}\n${result.stderr}`;
  const match = new RegExp(descriptor.versionPattern, "i").exec(output);
  const detectedVersion = match?.[1]?.trim();
  if (!detectedVersion) {
    return {
      ok: false,
      status: "skipped",
      reasonCode: "version-unreadable",
      reason: `La salida de versión de ${descriptor.label} no se pudo interpretar.`,
    };
  }
  const compatible =
    descriptor.versionPolicy === "major"
      ? detectedVersion.split(".")[0] === descriptor.version.split(".")[0]
      : detectedVersion === descriptor.version;
  if (!compatible) {
    const expected = expectedVersionLabel(descriptor);
    return {
      ok: false,
      status: "skipped",
      reasonCode: "version-mismatch",
      reason: `${descriptor.label} ${detectedVersion} no coincide con la versión fijada ${expected}; no se ejecuta.`,
      detectedVersion,
    };
  }
  return {
    ...resolved,
    expectedVersion: expectedVersionLabel(descriptor),
    detectedVersion,
  };
}
