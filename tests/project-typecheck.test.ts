import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  diagnosticKey,
  introducedDiagnostics,
  parseDiagnostics,
  typecheckProject,
  type TypecheckRunner,
  type TypecheckRunnerInput,
} from "../src/lib/project-typecheck.ts";
import { gatePatchOnDisk, type PatchGateHooks } from "../src/lib/patch-gate.ts";

/** Builds a throwaway project root with the files the gate looks for. */
async function makeRoot(files: string[]): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "gate-typecheck-"));
  for (const file of files) {
    const target = path.join(root, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, "// fixture\n", "utf8");
  }
  return root;
}

/** Records the call and answers with a canned compiler result. */
function stubRunner(result: {
  code: number | null;
  stdout?: string;
  stderr?: string;
  timedOut?: boolean;
}): { calls: TypecheckRunnerInput[]; runner: TypecheckRunner } {
  const calls: TypecheckRunnerInput[] = [];
  const runner: TypecheckRunner = async (input) => {
    calls.push(input);
    return {
      code: result.code,
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? "",
      timedOut: result.timedOut ?? false,
    };
  };
  return { calls, runner };
}

const TSC_LINE = "src/app/page.tsx(12,7): error TS2304: Cannot find name 'deleteAccount'.";

test("sin tsconfig el gate se saltea en vez de aprobar", async () => {
  const root = await makeRoot(["package.json"]);
  const { calls, runner } = stubRunner({ code: 0 });
  try {
    const verdict = await typecheckProject({ rootPath: root, runner });
    assert.equal(verdict.status, "skipped");
    assert.equal(verdict.reason, "sin-tsconfig");
    assert.equal(calls.length, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("sin TypeScript instalado el gate se saltea con su propio motivo", async () => {
  const root = await makeRoot(["tsconfig.json"]);
  const { runner } = stubRunner({ code: 0 });
  try {
    const verdict = await typecheckProject({ rootPath: root, runner });
    assert.equal(verdict.status, "skipped");
    assert.equal(verdict.reason, "sin-typescript-instalado");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("un proyecto que compila aprueba y corre el tsc del proyecto auditado", async () => {
  const root = await makeRoot(["tsconfig.json", "node_modules/typescript/lib/tsc.js"]);
  const { calls, runner } = stubRunner({ code: 0, stdout: "" });
  try {
    const verdict = await typecheckProject({ rootPath: root, runner });
    assert.equal(verdict.status, "ok");
    assert.equal(verdict.reason, undefined);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].cwd, path.resolve(root));
    assert.equal(calls[0].script, path.join(root, "node_modules", "typescript", "lib", "tsc.js"));
    assert.deepEqual(calls[0].args, ["--noEmit", "--pretty", "false"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("un error de tipos deja el gate en failed con el diagnostico", async () => {
  const root = await makeRoot(["tsconfig.json", "node_modules/typescript/lib/tsc.js"]);
  const { runner } = stubRunner({ code: 2, stdout: TSC_LINE });
  try {
    const verdict = await typecheckProject({ rootPath: root, runner });
    assert.equal(verdict.status, "failed");
    assert.equal(verdict.reason, "errores");
    assert.equal(verdict.errors?.length, 1);
    assert.match(verdict.errors?.[0] ?? "", /src\/app\/page\.tsx:12:7 error TS2304/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("un timeout no aprueba aunque la salida venga vacia", async () => {
  const root = await makeRoot(["tsconfig.json", "node_modules/typescript/lib/tsc.js"]);
  const { runner } = stubRunner({ code: null, timedOut: true });
  try {
    const verdict = await typecheckProject({ rootPath: root, runner });
    assert.equal(verdict.status, "failed");
    assert.equal(verdict.reason, "timeout");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("una salida sin diagnostico parseable igual es un failed, no un ok", async () => {
  const root = await makeRoot(["tsconfig.json", "node_modules/typescript/lib/tsc.js"]);
  const { runner } = stubRunner({ code: 1, stderr: "error TS5058: The specified path does not exist." });
  try {
    const verdict = await typecheckProject({ rootPath: root, runner });
    assert.equal(verdict.status, "failed");
    assert.equal(verdict.reason, "sin-diagnostico");
    assert.match(verdict.errors?.[0] ?? "", /TS5058/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("doce errores llegan al modelo como ocho lineas", async () => {
  const root = await makeRoot(["tsconfig.json", "node_modules/typescript/lib/tsc.js"]);
  const output = Array.from(
    { length: 12 },
    (_, i) => `src/f${i}.ts(1,1): error TS2304: Cannot find name 'x${i}'.`
  ).join("\n");
  const { runner } = stubRunner({ code: 2, stdout: output });
  try {
    const verdict = await typecheckProject({ rootPath: root, runner });
    assert.equal(verdict.errors?.length, 8);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("una ruta absoluta en el diagnostico sale relativa al proyecto", () => {
  const root = path.resolve("C:/tmp/audited");
  const output =
    `${path.join(root, "src", "deep", "page.tsx")}(3,9): error TS2322: ` +
    "Type 'string' is not assignable to type 'number'.";
  const errors = parseDiagnostics(output, root);
  assert.equal(errors.length, 1);
  assert.ok(errors[0].startsWith("src/deep/page.tsx:3:9"), errors[0]);
});

test("un gate que falla devuelve el archivo a su contenido anterior", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "gate-restore-"));
  const target = path.join(root, "page.tsx");
  const before = "export default function Page() { return null; }\n";
  const after = "export default function Page() { return broken; }\n";
  await writeFile(target, after, "utf8");

  const hooks: PatchGateHooks = {
    applyPatchToDisk: async ({ content }) => {
      await writeFile(target, content, "utf8");
    },
    gatePatch: async () => ({
      ok: false,
      status: "failed",
      reason: "errores",
      errors: ["page.tsx:1:40 error TS2304: Cannot find name 'broken'."],
      durationMs: 12,
    }),
  };

  try {
    const gated = await gatePatchOnDisk(hooks, { filePath: "page.tsx", content: after, before });
    assert.equal(gated.gate, undefined);
    assert.equal(gated.failure?.reason, "errores");
    assert.equal(gated.failure?.restored, true);
    assert.equal(await readFile(target, "utf8"), before);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("un gate que no corre deja el parche aceptado y sin veredicto", async () => {
  const gated = await gatePatchOnDisk(undefined, { filePath: "a.ts", content: "b", before: "a" });
  assert.equal(gated.gate, undefined);
  assert.equal(gated.failure, undefined);
});

test("un gate salteado acepta el parche pero lo dice", async () => {
  const hooks: PatchGateHooks = {
    gatePatch: async () => ({ ok: true, status: "skipped", reason: "sin-tsconfig", durationMs: 1 }),
  };
  const gated = await gatePatchOnDisk(hooks, { filePath: "a.ts", content: "b", before: "a" });
  assert.equal(gated.failure, undefined);
  assert.equal(gated.gate?.status, "skipped");
  assert.equal(gated.gate?.reason, "sin-tsconfig");
});

test("un error que solo cambió de línea no cuenta como nuevo", () => {
  const baseline = new Set([diagnosticKey("src/page.tsx:12:7 error TS2304: Cannot find name 'x'.")]);
  const after = ["src/page.tsx:44:9 error TS2304: Cannot find name 'x'."];
  assert.deepEqual(introducedDiagnostics(after, baseline), []);
});

test("un error nuevo sí rechaza el parche aunque el proyecto ya fallara", () => {
  const baseline = new Set([diagnosticKey("src/page.tsx:12:7 error TS2304: Cannot find name 'x'.")]);
  const after = [
    "src/page.tsx:44:9 error TS2304: Cannot find name 'x'.",
    "src/page.tsx:51:3 error TS2322: Type 'string' is not assignable to type 'number'.",
  ];
  const introduced = introducedDiagnostics(after, baseline);
  assert.equal(introduced.length, 1);
  assert.match(introduced[0], /TS2322/);
});
