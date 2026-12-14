import { test } from "node:test";
import assert from "node:assert/strict";

import { runChipLabel, runStatusGlyph } from "../src/lib/repair-run-label.ts";

test("cada estado tiene su glifo y un fallo no se marca con un visto", () => {
  assert.equal(runStatusGlyph("verified"), "✓");
  assert.equal(runStatusGlyph("partial"), "◐");
  assert.equal(runStatusGlyph("failed"), "✗");
  assert.equal(runStatusGlyph("no_changes"), "·");
  assert.equal(runStatusGlyph("reverted"), "↺");
  assert.notEqual(runStatusGlyph("failed"), runStatusGlyph("verified"));
  assert.equal(runStatusGlyph("desconocido"), "?");
});

test("el chip muestra la hora local cuando la corrida trae fecha", () => {
  const at = new Date(2026, 11, 14, 9, 5).toISOString();
  assert.equal(runChipLabel({ status: "verified", createdAt: at }), "✓ 09:05");
});

test("sin fecha válida queda solo el glifo", () => {
  assert.equal(runChipLabel({ status: "failed", createdAt: null }), "✗");
  assert.equal(runChipLabel({ status: "failed", createdAt: "no-es-fecha" }), "✗");
  assert.equal(runChipLabel({ status: "partial" }), "◐");
});
