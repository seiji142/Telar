import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { access, lstat, mkdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

/**
 * Isolation for a model-written patch: the file lands in a `git worktree` of
 * the audited project, compiles there, and only then is copied to the real
 * folder. Without a repo there is no worktree, and the caller must say so
 * instead of promising a guarantee it cannot keep.
 *
 * The worktree lives OUTSIDE the audited project on purpose: a worktree inside
 * it would show up in the user's `git status`.
 */

export type IsolationKind = "worktree" | "none";

/** Why isolation could not be used. Only present when kind is "none". */
export type IsolationSkipReason =
  | "sin-git"
  | "worktree-fallo"
  | "dependencias-fallaron"
  /** The tree has no usable compiler, so a patch could never earn a promotion. */
  | "sin-compilador";

export interface Sandbox {
  kind: IsolationKind;
  /** Where the patch is written. Equals the project root when there is no isolation. */
  root: string;
  projectRoot: string;
  reason?: IsolationSkipReason;
  /** False when dependencies could not be installed: compile there would lie. */
  ready: boolean;
}

export interface SandboxCommand {
  program: "git" | "npm";
  args: string[];
  cwd: string;
  timeoutMs: number;
}

export type SandboxRunner = (
  command: SandboxCommand
) => Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }>;

export interface SandboxInput {
  projectRoot: string;
  /** Full path of the worktree folder, owned by us (never inside the project). */
  sandboxRoot: string;
  runner?: SandboxRunner;
  /** `npm install` can be slow on a big project: 4 minutes unless told otherwise. */
  installTimeoutMs?: number;
}

const DEFAULT_INSTALL_TIMEOUT_MS = 240_000;

/** Absolute path of the sandbox for one project, under our storage folder. */
export function sandboxPathFor(worktreesRoot: string, projectId: number): string {
  return path.join(path.resolve(worktreesRoot), String(projectId));
}

/** Where the sandboxes live, relative to the app's working folder. */
export function defaultWorktreesRoot(): string {
  return path.join(process.cwd(), "storage", "worktrees");
}

/**
 * Drops the sandbox of a deleted project. The folder is a git worktree of the
 * audited repo, so the registration is removed with git first and the folder
 * with retries: Windows keeps a handle busy for a moment after a child exits.
 * Every failure is the caller's to swallow: the project row is already gone,
 * and a leftover folder must not turn that into a 500.
 */
export async function removeSandbox(input: {
  sandboxRoot: string;
  projectRoot?: string;
  runner?: SandboxRunner;
}): Promise<void> {
  const sandbox = path.resolve(input.sandboxRoot);
  const runner = input.runner ?? defaultRunner;
  const projectRoot = input.projectRoot ? path.resolve(input.projectRoot) : null;

  if (projectRoot && (await isGitRoot(projectRoot))) {
    await runner({
      program: "git",
      args: ["-C", projectRoot, "worktree", "remove", "--force", sandbox],
      cwd: projectRoot,
      timeoutMs: 60_000,
    }).catch(() => undefined);
    await runner({
      program: "git",
      args: ["-C", projectRoot, "worktree", "prune"],
      cwd: projectRoot,
      timeoutMs: 60_000,
    }).catch(() => undefined);
  }

  await rm(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 });
}

/**
 * Ensures a sandbox for the project. Reuses the worktree if it is already
 * there; installs dependencies once and again only when the lockfile changes.
 */
export async function ensureSandbox(input: SandboxInput): Promise<Sandbox> {
  const root = path.resolve(input.projectRoot);
  const sandbox = path.resolve(input.sandboxRoot);
  const runner = input.runner ?? defaultRunner;

  if (!(await isGitRoot(root))) {
    return { kind: "none", root, projectRoot: root, reason: "sin-git", ready: true };
  }

  // A worktree inside the project would dirty the user's tree: refuse it.
  if (isInside(sandbox, root)) {
    return { kind: "none", root, projectRoot: root, reason: "worktree-fallo", ready: true };
  }

  if (!(await exists(path.join(sandbox, ".git")))) {
    await mkdir(path.dirname(sandbox), { recursive: true });
    const added = await runner({
      program: "git",
      args: ["-C", root, "worktree", "add", "--detach", sandbox, "HEAD"],
      cwd: root,
      timeoutMs: 60_000,
    });
    if (added.code !== 0) {
      return { kind: "none", root, projectRoot: root, reason: "worktree-fallo", ready: true };
    }
  } else {
    // A reused worktree stays at the HEAD it was created with: a commit made
    // since then would be judged against yesterday's code. `-f` discards only
    // what lives in the sandbox (seeded files, rejected patches), never the
    // project.
    const head = await runner({
      program: "git",
      args: ["-C", root, "rev-parse", "HEAD"],
      cwd: root,
      timeoutMs: 15_000,
    });
    const commit = head.stdout.trim();
    // `rev-parse` prints a sha; anything else is not something to hand to git.
    if (head.code !== 0 || !/^[0-9a-f]{7,64}$/.test(commit)) {
      return { kind: "none", root, projectRoot: root, reason: "worktree-fallo", ready: true };
    }
    const moved = await runner({
      program: "git",
      args: ["-C", sandbox, "checkout", "-f", "-q", "--detach", commit],
      cwd: sandbox,
      timeoutMs: 30_000,
    });
    // A failed move (an `index.lock` left by a killed run, a pruned worktree)
    // would leave the sandbox on an older commit: the gate would approve code
    // from yesterday. No move, no verdict.
    if (moved.code !== 0) {
      return { kind: "none", root, projectRoot: root, reason: "worktree-fallo", ready: true };
    }
  }

  const installed = await ensureDependencies(
    sandbox,
    runner,
    input.installTimeoutMs && input.installTimeoutMs > 0 ? input.installTimeoutMs : DEFAULT_INSTALL_TIMEOUT_MS
  );
  if (!installed) {
    return { kind: "worktree", root: sandbox, projectRoot: root, reason: "dependencias-fallaron", ready: false };
  }

  return { kind: "worktree", root: sandbox, projectRoot: root, ready: true };
}

/**
 * Copies the involved files with the content the repair already read, so the
 * sandbox compiles against what the human has on screen and not only against
 * HEAD. It is an approximation, documented in the spec: a file outside the
 * involved list can still differ.
 */
export async function seedSandbox(sandbox: Sandbox, files: { filePath: string; content: string }[]): Promise<void> {
  if (sandbox.kind !== "worktree") return;
  for (const file of files) {
    try {
      await writeInside(sandbox.root, file.filePath, file.content);
    } catch {
      // A row that points outside is skipped instead of aborting the run: the
      // gate still compiles the tree and says whether it is off.
    }
  }
}

/** Writes the patched file into the sandbox (or the project when there is none). */
export async function writeInSandbox(sandbox: Sandbox, filePath: string, content: string): Promise<void> {
  await writeInside(sandbox.root, filePath, content);
}

/**
 * The path the model sends is untrusted twice: ".." and absolute paths are
 * refused by `resolveInside`, and a symlink inside the audited repo could still
 * point anywhere. The real folder decides at the end, because a link is only
 * resolved by the filesystem.
 */
async function writeInside(root: string, relativePath: string, content: string): Promise<void> {
  const target = resolveInside(root, relativePath);
  if (!target) throw new Error(`Ruta fuera del sandbox: ${relativePath}`);

  const directory = path.dirname(target);
  const realRoot = await realpath(root);
  const existing = await firstExisting(directory);
  const realExisting = await realpath(existing);
  if (realExisting !== realRoot && !realExisting.startsWith(realRoot + path.sep)) {
    throw new Error(`Ruta fuera del sandbox: ${relativePath}`);
  }

  await mkdir(directory, { recursive: true });
  const current = await lstat(target).catch(() => null);
  if (current?.isSymbolicLink()) throw new Error(`Ruta fuera del sandbox: ${relativePath}`);
  await writeFile(target, content.replace(/\r\n/g, "\n"), "utf8");
}

/** Deepest ancestor that already exists: `realpath` needs one. */
async function firstExisting(target: string): Promise<string> {
  let current = target;
  while (!(await exists(current))) {
    const parent = path.dirname(current);
    if (parent === current) return current;
    current = parent;
  }
  return current;
}

/** True when the patch really lives somewhere disposable and compiled there. */
export function isolationActive(sandbox: Sandbox): boolean {
  return sandbox.kind === "worktree" && sandbox.ready;
}

/**
 * Runs in flight, per project. Two runs share one sandbox, and the second one
 * resets it: the first would compile a tree without its own patch and promote
 * bytes nobody verified. The state is per process, which is what this app is
 * (one `next start`, one user); a multi-worker deploy would need a real lock.
 */
const runsInFlight = new Set<number>();

/** False when another repair of the same project is still running. */
export function beginRepair(projectId: number): boolean {
  if (runsInFlight.has(projectId)) return false;
  runsInFlight.add(projectId);
  return true;
}

export function endRepair(projectId: number): void {
  runsInFlight.delete(projectId);
}

async function ensureDependencies(sandbox: string, runner: SandboxRunner, timeoutMs: number): Promise<boolean> {
  if (!(await exists(path.join(sandbox, "package.json")))) return true;

  const lockPath = path.join(sandbox, "package-lock.json");
  const hasLock = await exists(lockPath);
  // Telar runs with NODE_ENV=production, so npm would skip devDependencies — and
  // the compiler lives there. The arguments are part of the marker: changing the
  // flags has to force a reinstall.
  const args = [hasLock ? "ci" : "install", "--include=dev", "--no-audit", "--no-fund"];
  const hash = `${hasLock ? await hashFile(lockPath) : "sin-lock"}|${args.join(" ")}`;
  const marker = path.join(sandbox, ".qa-deps");
  const previous = (await exists(marker)) ? (await readFile(marker, "utf8")).trim() : "";
  if (previous === hash && (await exists(path.join(sandbox, "node_modules")))) return true;

  const install = await runner({ program: "npm", args, cwd: sandbox, timeoutMs });
  if (install.code !== 0) return false;
  // A lockfile with zero packages leaves no `node_modules` behind. The marker is
  // only trusted together with the folder, so the folder is what the lockfile
  // would have installed: nothing.
  await mkdir(path.join(sandbox, "node_modules"), { recursive: true });
  await writeFile(marker, hash, "utf8");
  return true;
}

async function hashFile(target: string): Promise<string> {
  return createHash("sha256").update(await readFile(target)).digest("hex");
}

/** `.git` may be a directory or, in a worktree, a file. Both mean "repo root". */
async function isGitRoot(projectRoot: string): Promise<boolean> {
  try {
    const info = await stat(path.join(projectRoot, ".git"));
    return info.isDirectory() || info.isFile();
  } catch {
    return false;
  }
}

/**
 * A path inside the project root would dirty the user's tree, so it is refused
 * instead of being silently created.
 */
function isInside(candidate: string, root: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

/** Same rule as the project writer: a model-provided path never escapes the root. */
function resolveInside(root: string, relativePath: string): string | null {
  if (path.isAbsolute(relativePath)) return null;
  const normalized = relativePath.split(/[\\/]+/).filter(Boolean).join(path.sep);
  if (!normalized || normalized.split(path.sep).includes("..")) return null;
  const target = path.resolve(root, normalized);
  const rootWithSep = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (!target.startsWith(rootWithSep)) return null;
  return target;
}

async function exists(target: string): Promise<boolean> {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

interface Executable {
  file: string;
  /** Arguments that go before the command's own ones. */
  prefix: string[];
  /** Only for the `.cmd` fallback: `execFile` cannot start one without a shell. */
  shell: boolean;
}

/**
 * `git` is an `.exe` and runs shell-free. `npm` on Windows is `npm.cmd`, and
 * `execFile` cannot start one without a shell (`ENOENT`): running npm's own CLI
 * with the same `node` that runs us keeps the call shell-free and still kills
 * the real process on timeout. This was the bug that left every sandbox without
 * `node_modules`, so it is also covered by a test that really installs.
 */
function npmExecutable(): Executable {
  if (process.platform !== "win32") return { file: "npm", prefix: [], shell: false };
  const cli = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
  if (existsSync(cli)) return { file: process.execPath, prefix: [cli], shell: false };
  // Unusual install (nvm/fnm/volta): the CLI is not next to `node`. The shell is
  // the only way to reach `npm.cmd`; arguments are fixed strings, never user data.
  return { file: "npm.cmd", prefix: [], shell: true };
}

/** `execFile` without a shell: the only variable is the project's own config. */
const defaultRunner: SandboxRunner = ({ program, args, cwd, timeoutMs }) => {
  const npm = npmExecutable();
  const executable: Executable =
    program === "git" ? { file: "git", prefix: [], shell: false } : npm;

  return new Promise((resolve) => {
    execFile(
      executable.file,
      [...executable.prefix, ...args],
      {
        cwd,
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
        encoding: "utf8",
        shell: executable.shell,
      },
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
};
