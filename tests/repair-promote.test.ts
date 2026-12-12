import { test } from "node:test";
import assert from "node:assert/strict";

import { promotePatch, type CompileResult } from "../src/lib/repair-promote.ts";

const key = (line: string) => line;

/** Compiles from a script of answers, one per call, and records the writes. */
function harness(answers: CompileResult[]) {
  const writes: { filePath: string; content: string }[] = [];
  const calls: string[] = [];
  let index = 0;
  return {
    writes,
    calls,
    input: {
      projectRoot: "C:/proyecto",
      filePath: "src/page.tsx",
      content: "parche",
      before: "original",
      compile: async (rootPath: string) => {
        calls.push(rootPath);
        return answers[Math.min(index++, answers.length - 1)];
      },
      write: async (filePath: string, content: string) => {
        writes.push({ filePath, content });
      },
      diagnosticKey: key,
    },
  };
}

test("un parche que compila en el proyecto se queda", async () => {
  const h = harness([{ status: "ok", durationMs: 10 }, { status: "ok", durationMs: 10 }]);
  const outcome = await promotePatch(h.input);
  assert.equal(outcome.promoted, true);
  assert.equal(outcome.verified, true);
  assert.deepEqual(h.writes, [{ filePath: "src/page.tsx", content: "parche" }]);
});

test("el sandbox aprobó pero el proyecto real introduce un error: vuelve el original", async () => {
  const h = harness([
    { status: "ok", durationMs: 10 },
    { status: "failed", errors: ["src/page.tsx:1:1 error TS2322: tipo"], durationMs: 12 },
  ]);
  const outcome = await promotePatch(h.input);
  assert.equal(outcome.promoted, false);
  assert.deepEqual(outcome.errors, ["src/page.tsx:1:1 error TS2322: tipo"]);
  // Se escribió el parche y después el original: el árbol queda como estaba.
  assert.deepEqual(h.writes.map((w) => w.content), ["parche", "original"]);
});

test("un proyecto que ya no compilaba acepta el parche si no agrega errores", async () => {
  const h = harness([
    { status: "failed", errors: ["viejo.ts:1 error TS1"], durationMs: 10 },
    { status: "failed", errors: ["viejo.ts:1 error TS1"], durationMs: 10 },
  ]);
  const outcome = await promotePatch(h.input);
  assert.equal(outcome.promoted, true);
});

test("si el proyecto no tiene compilador se escribe y se dice que nadie revisó", async () => {
  const h = harness([{ status: "skipped", reason: "sin-tsconfig", durationMs: 1 }]);
  const outcome = await promotePatch(h.input);
  assert.equal(outcome.promoted, true);
  assert.equal(outcome.verified, false);
  assert.deepEqual(h.writes.map((w) => w.content), ["parche"]);
});

test("si el compilador desaparece después de escribir, no se tira un arreglo real", async () => {
  const h = harness([{ status: "ok", durationMs: 10 }, { status: "skipped", reason: "timeout", durationMs: 20 }]);
  const outcome = await promotePatch(h.input);
  assert.equal(outcome.promoted, true);
  assert.equal(outcome.verified, false);
  assert.deepEqual(h.writes.map((w) => w.content), ["parche"]);
});

test("la duración sumada es la de las dos compilaciones", async () => {
  const h = harness([{ status: "ok", durationMs: 10 }, { status: "ok", durationMs: 40 }]);
  const outcome = await promotePatch(h.input);
  assert.equal(outcome.durationMs, 50);
});
