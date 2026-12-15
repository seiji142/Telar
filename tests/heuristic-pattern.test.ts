import { test } from "node:test";
import assert from "node:assert/strict";

import { heuristicDefectLine, isWideFixedWidthRule } from "../src/lib/heuristic-pattern.ts";

test("max-width y min-width ya no se leen como un width fijo (L9)", () => {
  // El regex viejo matcheaba `width: 720px` dentro de `max-width: 720px` e
  // inventaba un overflow en una regla válida.
  assert.equal(isWideFixedWidthRule("max-width: 720px"), false);
  assert.equal(isWideFixedWidthRule("min-width: 800px"), false);
  assert.equal(isWideFixedWidthRule("stroke-width: 500px"), false);
  assert.equal(heuristicDefectLine("  max-width: 720px;"), false);
});

test("un width fijo de 450px o más sí cuenta", () => {
  assert.equal(isWideFixedWidthRule("width: 480px;"), true);
  assert.equal(isWideFixedWidthRule(".card { width: 620px; }"), true);
  assert.equal(isWideFixedWidthRule("width: 300px;"), false);
  assert.equal(isWideFixedWidthRule("width: 37.5rem"), false);
});

test("una regla con max-width y un width fijo angosto no dispara", () => {
  assert.equal(isWideFixedWidthRule("max-width: 720px; width: 300px;"), false);
  assert.equal(isWideFixedWidthRule("max-width: 720px; width: 500px;"), true);
});

test("los marcadores explícitos siguen siendo defectos para la heurística", () => {
  assert.equal(heuristicDefectLine("// TODO_BUG: falta validar"), true);
  assert.equal(heuristicDefectLine('throw new Error("roto")'), true);
  assert.equal(heuristicDefectLine("const x = a.undefined.toFixed(2);"), true);
  assert.equal(heuristicDefectLine("const total = prices.reduce((a, b) => a + b, 0);"), false);
});
