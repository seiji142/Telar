import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  beginRepair,
  endRepair,
  ensureSandbox,
  isolationActive,
  removeSandbox,
  sandboxPathFor,
  seedSandbox,
  writeInSandbox,
  type SandboxCommand,
} from "../src/lib/repair-sandbox.ts";

/** Records the commands the sandbox would run; answers with a canned result. */
function stubRunner(result: { code: number | null } = { code: 0 }) {
  const calls: SandboxCommand[] = [];
  const runner = async (command: SandboxCommand) => {
    calls.push(command);
    if (command.program === "git" && command.args.includes("rev-parse")) {
      return { code: 0, stdout: "abc1234\n", stderr: "", timedOut: false };
    }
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
    const installs = calls.filter((c) => c.program === "npm");
    assert.equal(installs.length, 1);
    // TypeScript vive en devDependencies y la app corre con NODE_ENV=production:
    // sin `--include=dev` el sandbox no tiene compilador y el gate dice skipped.
    assert.ok(installs[0].args.includes("--include=dev"), "el install tiene que traer devDependencies");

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
    // Una ruta absoluta de este sistema, no una de Windows: en Linux "C:\..."
    // es un nombre de archivo valido y no escapa.
    const absolute = path.join(path.parse(root).root, "evil.css");
    await assert.rejects(() => writeInSandbox(sandbox, absolute, "x"), /fuera del sandbox/);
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
  assert.equal(isolationActive({ kind: "none", root: "x", projectRoot: "x", ready: true }), false);
  assert.equal(isolationActive({ kind: "worktree", root: "s", projectRoot: "p", ready: true }), true);
  // Dependencias sin instalar: compilar ahí diría `skipped`, no `ok`.
  assert.equal(isolationActive({ kind: "worktree", root: "s", projectRoot: "p", ready: false }), false);
  assert.equal(
    isolationActive({ kind: "worktree", root: "s", projectRoot: "p", ready: false, reason: "dependencias-fallaron" }),
    false
  );
});

test("si las dependencias no se instalan el sandbox queda no listo y lo dice", async () => {
  const root = await makeRepo(["package.json", "package-lock.json"]);
  const out = await mkdtemp(path.join(tmpdir(), "sandbox-out-"));
  const sandboxRoot = path.join(out, "9");
  // git funciona, npm no: el sandbox existe pero no puede compilar nada.
  const runner = async (command: SandboxCommand) => {
    if (command.program === "git" && command.args.includes("worktree")) {
      const target = command.args[command.args.length - 2];
      await mkdir(target, { recursive: true });
      await writeFile(path.join(target, ".git"), "gitdir: somewhere\n", "utf8");
      for (const file of ["package.json", "package-lock.json"]) {
        await writeFile(path.join(target, file), await readFile(path.join(command.cwd, file), "utf8"), "utf8");
      }
      return { code: 0, stdout: "", stderr: "", timedOut: false };
    }
    return { code: 1, stdout: "", stderr: "npm ERR! network", timedOut: false };
  };
  try {
    const sandbox = await ensureSandbox({ projectRoot: root, sandboxRoot, runner });
    assert.equal(sandbox.kind, "worktree");
    assert.equal(sandbox.ready, false);
    assert.equal(sandbox.reason, "dependencias-fallaron");
    assert.equal(isolationActive(sandbox), false);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(out, { recursive: true, force: true });
  }
});

test(
  "el runner real instala con npm en Windows y deja el sandbox listo",
  { timeout: 180_000 },
  async () => {
    // El bug que esto cubre: `execFile("npm")` da ENOENT porque npm es un .cmd.
    // Un paquete sin dependencias no necesita red ni cache.
    const root = await mkdtemp(path.join(tmpdir(), "sandbox-real-"));
    const out = await mkdtemp(path.join(tmpdir(), "sandbox-real-out-"));
    const sandboxRoot = path.join(out, "11");
    const name = "sandbox-fixture";
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ name, version: "1.0.0" }, null, 2),
      "utf8"
    );
    await writeFile(
      path.join(root, "package-lock.json"),
      JSON.stringify(
        { name, version: "1.0.0", lockfileVersion: 3, requires: true, packages: { "": { name, version: "1.0.0" } } },
        null,
        2
      ),
      "utf8"
    );
    const git = (args: string[]) =>
      new Promise<number | null>((resolve) =>
        execFile("git", args, { cwd: root, windowsHide: true }, (error) => resolve(error ? 1 : 0))
      );
    try {
      assert.equal(await git(["init", "-q"]), 0);
      await git(["add", "."]);
      assert.equal(
        await git(["-c", "user.email=qa@local", "-c", "user.name=qa", "commit", "-q", "-m", "base"]),
        0
      );

      const sandbox = await ensureSandbox({ projectRoot: root, sandboxRoot });
      assert.equal(sandbox.kind, "worktree");
      assert.equal(sandbox.ready, true);
      assert.equal(isolationActive(sandbox), true);
      assert.equal(await stat(path.join(sandboxRoot, "node_modules")).then(() => true).catch(() => false), true);
      assert.equal(await stat(path.join(sandboxRoot, ".qa-deps")).then(() => true).catch(() => false), true);

      // Un commit nuevo en el proyecto tiene que llegar al worktree reutilizado:
      // si no, el veredicto juzga código viejo.
      await writeFile(path.join(root, "nota.txt"), "version nueva\n", "utf8");
      await git(["add", "."]);
      assert.equal(
        await git(["-c", "user.email=qa@local", "-c", "user.name=qa", "commit", "-q", "-m", "cambio"]),
        0
      );
      const again = await ensureSandbox({ projectRoot: root, sandboxRoot });
      assert.equal(again.kind, "worktree");
      // git puede entregar CRLF en Windows; lo que importa es el contenido.
      assert.equal((await readFile(path.join(sandboxRoot, "nota.txt"), "utf8")).replace(/\r\n/g, "\n"), "version nueva\n");
    } finally {
      await rm(out, { recursive: true, force: true });
      await rm(root, { recursive: true, force: true });
    }
  }
);

test("el path del sandbox cuelga de nuestra carpeta, por proyecto", () => {
  assert.equal(sandboxPathFor("C:/telar/storage/worktrees", 42), path.join(path.resolve("C:/telar/storage/worktrees"), "42"));
});

test("una corrida por proyecto: la segunda no puede pisar el sandbox de la primera", () => {
  // Comparten sandbox y el segundo `checkout -f` borraría el parche staged del
  // primero: el primero compilaría un árbol sin su parche y lo promovería.
  assert.equal(beginRepair(101), true);
  assert.equal(beginRepair(101), false);
  assert.equal(beginRepair(102), true, "otro proyecto no comparte sandbox");
  endRepair(101);
  assert.equal(beginRepair(101), true, "al terminar se puede reintentar");
  endRepair(101);
  endRepair(102);
});

test("un worktree que no se puede mover al HEAD actual no da veredicto", async () => {
  // Si el checkout falla (index.lock, worktree podado), compilar ahí juzgaría
  // código viejo y aceptaría un parche contra ayer.
  const root = await makeRepo(["package.json"]);
  const out = await mkdtemp(path.join(tmpdir(), "sandbox-out-"));
  const sandboxRoot = path.join(out, "13");
  const runner = async (command: SandboxCommand) => {
    if (command.program === "git" && command.args.includes("rev-parse")) {
      return { code: 0, stdout: "abc1234\n", stderr: "", timedOut: false };
    }
    if (command.program === "git" && command.args.includes("checkout")) {
      return { code: 1, stdout: "", stderr: "fatal: index.lock", timedOut: false };
    }
    return { code: 0, stdout: "", stderr: "", timedOut: false };
  };
  try {
    // Primero existe el worktree (el stub lo crea con su `.git`), después la
    // reutilización intenta moverlo y falla.
    await ensureSandbox({ projectRoot: root, sandboxRoot, runner: stubRunner().runner });
    const sandbox = await ensureSandbox({ projectRoot: root, sandboxRoot, runner });
    assert.equal(sandbox.kind, "none");
    assert.equal(sandbox.reason, "worktree-fallo");
    assert.equal(isolationActive(sandbox), false);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(out, { recursive: true, force: true });
  }
});

test("un symlink dentro del sandbox no deja escribir afuera", async () => {
  // Un repo puede traer links. La ruta es válida (`escape/evil.ts`), pero el
  // link la saca del sandbox: el filesystem real es el que decide.
  const root = await makeRepo(["package.json"]);
  const out = await mkdtemp(path.join(tmpdir(), "sandbox-out-"));
  const outside = await mkdtemp(path.join(tmpdir(), "sandbox-fuera-"));
  const sandboxRoot = path.join(out, "12");
  try {
    const sandbox = await ensureSandbox({ projectRoot: root, sandboxRoot, runner: stubRunner().runner });
    await symlink(outside, path.join(sandboxRoot, "escape"), "junction");
    await assert.rejects(() => writeInSandbox(sandbox, "escape/evil.ts", "robado"), /fuera del sandbox/);
    assert.equal(await stat(path.join(outside, "evil.ts")).then(() => true).catch(() => false), false);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(out, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("borrar el proyecto desregistra el worktree y borra su carpeta", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "telar-sbx-"));
  const calls: SandboxCommand[] = [];
  const runner = async (command: SandboxCommand) => {
    calls.push(command);
    return { code: 0, stdout: "", stderr: "", timedOut: false };
  };
  try {
    await mkdir(path.join(root, "repo", ".git"), { recursive: true });
    const sandboxRoot = sandboxPathFor(path.join(root, "worktrees"), 7);
    await mkdir(sandboxRoot, { recursive: true });
    await writeFile(path.join(sandboxRoot, "demasiado.ts"), "x", "utf8");

    await removeSandbox({ sandboxRoot, projectRoot: path.join(root, "repo"), runner });

    assert.equal(await stat(sandboxRoot).then(() => true).catch(() => false), false, "la carpeta se borra");
    assert.ok(
      calls.some((call) => call.args.includes("remove") && call.args.includes("--force") && call.args.includes(sandboxRoot)),
      "pide a git desregistrar el worktree"
    );
    assert.ok(calls.some((call) => call.args.includes("prune")), "poda registros huérfanos");
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
});

test("sin proyecto git el sandbox igual se borra", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "telar-sbx-"));
  const calls: SandboxCommand[] = [];
  try {
    const sandboxRoot = sandboxPathFor(path.join(root, "worktrees"), 8);
    await mkdir(sandboxRoot, { recursive: true });
    await writeFile(path.join(sandboxRoot, "a.ts"), "x", "utf8");

    await removeSandbox({
      sandboxRoot,
      runner: async (command) => {
        calls.push(command);
        return { code: 0, stdout: "", stderr: "", timedOut: false };
      },
    });

    assert.equal(calls.length, 0, "sin repo no llama a git");
    assert.equal(await stat(sandboxRoot).then(() => true).catch(() => false), false);
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
});

test("si git falla la carpeta se borra igual", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "telar-sbx-"));
  try {
    await mkdir(path.join(root, "repo", ".git"), { recursive: true });
    const sandboxRoot = sandboxPathFor(path.join(root, "worktrees"), 9);
    await mkdir(sandboxRoot, { recursive: true });

    await removeSandbox({
      sandboxRoot,
      projectRoot: path.join(root, "repo"),
      runner: async () => ({ code: 128, stdout: "", stderr: "fatal", timedOut: false }),
    });

    assert.equal(await stat(sandboxRoot).then(() => true).catch(() => false), false);
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
});

test("el checkout de otro proyecto en storage no entra en el build propio", async () => {
  // El sandbox vive en `storage/worktrees/<id>` y adentro hay código de OTRO
  // proyecto, con sus rutas. Si el build propio lo escanea, compila ajena con
  // nuestras rutas y falla: pasó de verdad, con el demo shop.
  const root = process.cwd();
  const tsconfig = JSON.parse(await readFile(path.join(root, "tsconfig.json"), "utf8"));
  assert.ok(
    (tsconfig.exclude ?? []).includes("storage"),
    "tsconfig.json debe excluir storage/: adentro viven checkouts de proyectos auditados"
  );
  const eslint = await readFile(path.join(root, "eslint.config.mjs"), "utf8");
  assert.match(eslint, /storage\/\*\*/, "eslint.config.mjs debe ignorar storage/");
});
