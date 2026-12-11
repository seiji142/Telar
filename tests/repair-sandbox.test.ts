import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  ensureSandbox,
  sandboxPathFor,
  seedSandbox,
  shouldPromote,
  writeInSandbox,
  type SandboxCommand,
} from "../src/lib/repair-sandbox.ts";

/** Records the commands the sandbox would run; answers with a canned result. */
function stubRunner(result: { code: number | null } = { code: 0 }) {
  const calls: SandboxCommand[] = [];
  const runner = async (command: SandboxCommand) => {
    calls.push(command);
    if (command.program === "git" && command.args.includes("worktree")) {
      // Simulate what git does: create the worktree folder with its `.git` file
      // and a checkout of HEAD (the fixture copies the tracked files it needs).
      const target = command.args[command.args.length - 2];
      await mkdir(target, { recursive: true });
      await writeFile(path.join(target, ".git"), "gitdir: somewhere\n", "utf8");
      for (const file of ["package.json", "package-lock.json"]) {
        const source = path.join(command.cwd, file);
        if (await stat(source).then(() => true).catch(() => false)) {
          await writeFile(path.join(target, file), await readFile(source, "utf8"), "utf8");
        }
      }
      return { code: result.code, stdout: "", stderr: "", timedOut: false };
    }
    return { code: result.code, stdout: "", stderr: "", timedOut: false };
  };
  // `npm install` leaves node_modules behind: the stub has to do the same or the
  // next call thinks nothing was installed.
  const runnerWithInstall = async (command: SandboxCommand) => {
    const outcome = await runner(command);
    if (command.program === "npm" && outcome.code === 0) {
      await mkdir(path.join(command.cwd, "node_modules"), { recursive: true });
    }
    return outcome;
  };
  return { calls, runner: runnerWithInstall };
}

async function makeRepo(files: string[]): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "sandbox-repo-"));
  await writeFile(path.join(root, ".git"), "gitdir: fake\n", "utf8");
  for (const file of files) {
    const target = path.join(root, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, "// fixture\n", "utf8");
  }
  return root;
}

test("un proyecto sin .git no se aísla y lo dice", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "sandbox-nogit-"));
  const sandboxRoot = await mkdtemp(path.join(tmpdir(), "sandbox-out-"));
  try {
    const sandbox = await ensureSandbox({ projectRoot: root, sandboxRoot: path.join(sandboxRoot, "1") });
    assert.equal(sandbox.kind, "none");
    assert.equal(sandbox.reason, "sin-git");
    assert.equal(sandbox.root, path.resolve(root));
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(sandboxRoot, { recursive: true, force: true });
  }
});

test("un proyecto git crea el worktree fuera del proyecto y una sola vez", async () => {
  const root = await makeRepo(["package.json", "package-lock.json"]);
  const out = await mkdtemp(path.join(tmpdir(), "sandbox-out-"));
  const sandboxRoot = path.join(out, "7");
  const { calls, runner } = stubRunner();
  try {
    const first = await ensureSandbox({ projectRoot: root, sandboxRoot, runner });
    assert.equal(first.kind, "worktree");
    assert.equal(first.root, path.resolve(sandboxRoot));
    assert.equal(first.ready, true);

    const worktreeCalls = calls.filter((c) => c.program === "git" && c.args.includes("worktree"));
    assert.equal(worktreeCalls.length, 1);
    assert.deepEqual(worktreeCalls[0].args.slice(0, 4), ["-C", path.resolve(root), "worktree", "add"]);
    assert.ok(worktreeCalls[0].args.includes("--detach"));

    // Segunda vez: reutiliza, no crea otro worktree.
    const second = await ensureSandbox({ projectRoot: root, sandboxRoot, runner });
    assert.equal(second.kind, "worktree");
    assert.equal(calls.filter((c) => c.program === "git" && c.args.includes("worktree")).length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(out, { recursive: true, force: true });
  }
});

test("las dependencias se instalan una vez y se repiten si cambia el lockfile", async () => {
  const root = await makeRepo(["package.json", "package-lock.json"]);
  const out = await mkdtemp(path.join(tmpdir(), "sandbox-out-"));
  const sandboxRoot = path.join(out, "3");
  const { calls, runner } = stubRunner();
  try {
    await ensureSandbox({ projectRoot: root, sandboxRoot, runner });
    assert.equal(calls.filter((c) => c.program === "npm").length, 1);

    await ensureSandbox({ projectRoot: root, sandboxRoot, runner });
    assert.equal(calls.filter((c) => c.program === "npm").length, 1, "no reinstala sin cambios");

    await writeFile(path.join(sandboxRoot, "package-lock.json"), "// otro lock\n", "utf8");
    await ensureSandbox({ projectRoot: root, sandboxRoot, runner });
    assert.equal(calls.filter((c) => c.program === "npm").length, 2, "reinstala con otro lockfile");
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(out, { recursive: true, force: true });
  }
});

test("un sandbox dentro del proyecto se rechaza: le ensuciaría el árbol", async () => {
  const root = await makeRepo(["package.json"]);
  try {
    const sandbox = await ensureSandbox({ projectRoot: root, sandboxRoot: path.join(root, ".qa-worktree") });
    assert.equal(sandbox.kind, "none");
    assert.equal(sandbox.reason, "worktree-fallo");
    assert.equal(await stat(path.join(root, ".qa-worktree")).then(() => true).catch(() => false), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("escribir en el sandbox no toca el proyecto real", async () => {
  const root = await makeRepo(["package.json"]);
  const out = await mkdtemp(path.join(tmpdir(), "sandbox-out-"));
  const sandboxRoot = path.join(out, "5");
  try {
    const sandbox = await ensureSandbox({ projectRoot: root, sandboxRoot, runner: stubRunner().runner });
    await writeInSandbox(sandbox, "style.css", "body { color: red; }\n");
    assert.equal(await readFile(path.join(sandboxRoot, "style.css"), "utf8"), "body { color: red; }\n");
    await assert.rejects(() => readFile(path.join(root, "style.css"), "utf8"));
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(out, { recursive: true, force: true });
  }
});

test("una ruta que intenta escapar del sandbox se rechaza", async () => {
  const root = await makeRepo(["package.json"]);
  const out = await mkdtemp(path.join(tmpdir(), "sandbox-out-"));
  try {
    const sandbox = await ensureSandbox({ projectRoot: root, sandboxRoot: path.join(out, "6"), runner: stubRunner().runner });
    await assert.rejects(() => writeInSandbox(sandbox, "../afuera.css", "x"), /fuera del sandbox/);
    await assert.rejects(() => writeInSandbox(sandbox, "C:\\Windows\\evil.css", "x"), /fuera del sandbox/);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(out, { recursive: true, force: true });
  }
});

test("sembrar el sandbox copia solo los archivos involucrados", async () => {
  const root = await makeRepo(["package.json"]);
  const out = await mkdtemp(path.join(tmpdir(), "sandbox-out-"));
  const sandboxRoot = path.join(out, "8");
  try {
    const sandbox = await ensureSandbox({ projectRoot: root, sandboxRoot, runner: stubRunner().runner });
    await seedSandbox(sandbox, [{ filePath: "src/page.tsx", content: "export const x = 1;\n" }]);
    assert.equal(await readFile(path.join(sandboxRoot, "src", "page.tsx"), "utf8"), "export const x = 1;\n");
    await assert.rejects(() => readFile(path.join(root, "src", "page.tsx"), "utf8"));
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(out, { recursive: true, force: true });
  }
});

test("sin aislamiento nunca se promueve; con worktree, solo si compiló", () => {
  assert.equal(shouldPromote({ kind: "none", root: "x", projectRoot: "x", ready: true }, "ok"), false);
  const worktree = { kind: "worktree" as const, root: "s", projectRoot: "p", ready: true };
  assert.equal(shouldPromote(worktree, "ok"), true);
  assert.equal(shouldPromote(worktree, "preexisting"), true);
  assert.equal(shouldPromote(worktree, "skipped"), false);
  assert.equal(shouldPromote(worktree, "failed"), false);
});

test("el path del sandbox cuelga de nuestra carpeta, por proyecto", () => {
  assert.equal(sandboxPathFor("C:/telar/storage/worktrees", 42), path.join(path.resolve("C:/telar/storage/worktrees"), "42"));
});
