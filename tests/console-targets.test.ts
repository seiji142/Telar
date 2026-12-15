import { test } from "node:test";
import assert from "node:assert/strict";

import {
  consoleTargets,
  firstStackFrame,
  resolveSourceFile,
  type ConsoleErrorLike,
} from "../src/lib/console-targets.ts";

const files = [
  { filePath: "src/components/Cart.tsx" },
  { filePath: "src/app/page.tsx" },
  { filePath: "app.js" },
];

const error = (overrides: Partial<ConsoleErrorLike> = {}): ConsoleErrorLike => ({
  level: "error",
  message: "TypeError: Cannot read properties of null (reading 'discount')",
  source: "http://127.0.0.1:3301/src/components/Cart.tsx",
  line: 42,
  ...overrides,
});

test("el primer frame del stack da la fuente y la línea", () => {
  const stack = [
    "TypeError: boom",
    "    at Cart (http://127.0.0.1:3301/src/components/Cart.tsx:42:13)",
    "    at renderWithHooks (node:internal/x:1:1)",
  ].join("\n");
  assert.deepEqual(firstStackFrame(stack), {
    source: "http://127.0.0.1:3301/src/components/Cart.tsx",
    line: 42,
    column: 13,
  });
});

test("un stack sin frames útiles no inventa nada", () => {
  assert.equal(firstStackFrame(undefined), null);
  assert.equal(firstStackFrame("TypeError: boom"), null);
});

test("un frame de script inline no cuenta como archivo", () => {
  const stack = [
    "TypeError: boom",
    "    at boom (<anonymous>:2:46)",
    "    at run (http://127.0.0.1:3320/app.js:2:18)",
  ].join("\n");
  assert.deepEqual(firstStackFrame(stack), { source: "http://127.0.0.1:3320/app.js", line: 2, column: 18 });
});

test("una URL de dev resuelve al archivo del proyecto", () => {
  assert.equal(resolveSourceFile("http://127.0.0.1:3301/src/components/Cart.tsx?t=123", files), "src/components/Cart.tsx");
});

test("un path de webpack-internal también resuelve", () => {
  assert.equal(
    resolveSourceFile("webpack-internal:///(app-pages-browser)/./src/app/page.tsx", files),
    "src/app/page.tsx"
  );
});

test("un chunk compilado o node_modules no es un archivo del proyecto", () => {
  assert.equal(resolveSourceFile("http://127.0.0.1:3301/_next/static/chunks/app/page-abc.js", files), null);
  assert.equal(resolveSourceFile("node_modules/react/index.js", files), null);
});

test("un error de consola con archivo resuelto es un blanco reparable", () => {
  const [target] = consoleTargets([error()], files);
  assert.equal(target.kind, "console");
  assert.equal(target.filePath, "src/components/Cart.tsx");
  assert.equal(target.line, 42);
  assert.match(target.label, /Error de consola: TypeError/);
  assert.match(target.label, /src\/components\/Cart\.tsx:42/);
});

test("los warnings y los errores sin archivo resuelto no son blancos", () => {
  const targets = consoleTargets(
    [
      error({ level: "warning" }),
      error({ message: "", source: "http://127.0.0.1:3301/_next/static/chunks/x.js" }),
    ],
    files
  );
  assert.equal(targets.length, 0);
});

test("dos errores en la misma línea son un blanco y el tope es dos", () => {
  const targets = consoleTargets(
    [
      error(),
      error({ message: "otro texto en la misma línea" }),
      error({ source: "http://127.0.0.1:3301/src/app/page.tsx", line: 7 }),
      error({ source: "http://127.0.0.1:3301/app.js", line: 3 }),
    ],
    files
  );
  assert.equal(targets.length, 2);
  assert.equal(new Set(targets.map((target) => target.selector)).size, 2);
});

test("un error sin línea todavía nombra el archivo", () => {
  const [target] = consoleTargets([error({ line: 0 })], files);
  assert.equal(target.filePath, "src/components/Cart.tsx");
  assert.equal(target.line, undefined);
  assert.equal(target.label.includes(":0"), false);
});
