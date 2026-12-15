import { test } from "node:test";
import assert from "node:assert/strict";

import { readFileWindow, FILE_WINDOW_TOKENS } from "../src/lib/file-window.ts";
import { CHARS_PER_TOKEN } from "../src/lib/token-estimate.ts";

function manyLines(count: number, prefix = "linea"): string {
  return Array.from({ length: count }, (_, index) => `${prefix} ${index + 1} de relleno suficiente`).join("\n");
}

test("un archivo chico se devuelve entero, sin recortar", () => {
  const content = "a\nb\nc";
  const window = readFileWindow(content);
  assert.equal(window.content, content);
  assert.equal(window.startLine, 1);
  assert.equal(window.endLine, 3);
  assert.equal(window.totalLines, 3);
  assert.equal(window.truncated, false);
});

test("un archivo grande sin rango ni ancla se recorta por el tope", () => {
  const window = readFileWindow(manyLines(2000));
  assert.equal(window.truncated, true);
  assert.equal(window.startLine, 1);
  assert.ok(window.endLine < 2000, `debería cortar antes del final, cortó en ${window.endLine}`);
  assert.ok(!window.content.includes("linea 2000"));
});

test("una ventana no supera el presupuesto de tokens", () => {
  const window = readFileWindow(manyLines(2000));
  const tokens = Math.ceil(window.content.length / CHARS_PER_TOKEN);
  assert.ok(tokens <= FILE_WINDOW_TOKENS + 40, `la ventana pesó ${tokens} tokens`);
});

test("con un ancla, la ventana incluye la línea del error", () => {
  const content = manyLines(2000);
  const anchorLine = 1500;
  const window = readFileWindow(content, { anchorLine });
  assert.ok(window.startLine <= anchorLine, `${window.startLine} debería ser <= ${anchorLine}`);
  assert.ok(window.endLine >= anchorLine, `${window.endLine} debería ser >= ${anchorLine}`);
  assert.ok(window.content.includes(`linea ${anchorLine} de relleno`));
});

test("un rango explícito que entra en el presupuesto se respeta exacto", () => {
  const window = readFileWindow(manyLines(2000), { startLine: 40, endLine: 60 });
  assert.equal(window.startLine, 40);
  assert.equal(window.endLine, 60);
  assert.equal(window.truncated, false);
  assert.equal(window.content.split("\n").length, 21);
  assert.ok(window.content.startsWith("linea 40 "));
  assert.ok(window.content.endsWith("linea 60 de relleno suficiente"));
});

test("start_line sin end_line comienza donde pidió el modelo", () => {
  const window = readFileWindow(manyLines(2000), { startLine: 40 });
  assert.equal(window.startLine, 40);
  assert.ok(window.content.startsWith("linea 40 "));
});

test("end_line sin start_line lee desde el inicio hasta esa línea", () => {
  const window = readFileWindow(manyLines(2000), { endLine: 60 });
  assert.equal(window.startLine, 1);
  assert.equal(window.endLine, 60);
  assert.equal(window.truncated, false);
  assert.equal(window.content.split("\n").length, 60);
});

test("un rango explícito demasiado grande se recorta al tope", () => {
  const window = readFileWindow(manyLines(2000), { startLine: 1, endLine: 2000 });
  assert.equal(window.startLine, 1);
  assert.equal(window.truncated, true);
  assert.ok(window.endLine < 2000);
});

test("un rango invertido no rompe y cae al comportamiento por defecto", () => {
  const window = readFileWindow(manyLines(30), { startLine: 20, endLine: 5 });
  assert.equal(window.startLine, 1);
  assert.equal(window.endLine, 30);
  assert.equal(window.truncated, false);
});

test("un rango fuera del archivo se recorta a los límites", () => {
  const window = readFileWindow(manyLines(30), { startLine: 25, endLine: 90 });
  assert.equal(window.startLine, 25);
  assert.equal(window.endLine, 30);
  assert.equal(window.truncated, false);
});

test("un ancla fuera del archivo no explota", () => {
  const window = readFileWindow(manyLines(30), { anchorLine: 9999 });
  assert.ok(window.endLine <= 30);
  assert.ok(window.startLine >= 1);
});

test("una sola línea se puede pedir sola", () => {
  const window = readFileWindow(manyLines(30), { startLine: 7, endLine: 7 });
  assert.equal(window.content, "linea 7 de relleno suficiente");
  assert.equal(window.startLine, 7);
  assert.equal(window.endLine, 7);
});

test("una línea minificada enorme también respeta el presupuesto", () => {
  const window = readFileWindow("x".repeat(20_000), { maxTokens: 100 });
  assert.ok(window.content.length <= 370, `la línea devolvió ${window.content.length} caracteres`);
  assert.equal(window.startLine, 1);
  assert.equal(window.endLine, 1);
  assert.equal(window.totalLines, 1);
  assert.equal(window.truncated, true);
});

test("una línea recortada permite leer el tramo siguiente por offset", () => {
  const content = "0123456789".repeat(1000);
  const first = readFileWindow(content, { maxTokens: 100 });
  assert.ok(first.nextStartChar, "el primer tramo debe indicar dónde continuar");

  const second = readFileWindow(content, { maxTokens: 100, startChar: first.nextStartChar });
  assert.equal(second.startChar, first.nextStartChar);
  assert.equal(second.content, content.slice(first.content.length, first.content.length + second.content.length));
});
