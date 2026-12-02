import { test } from "node:test";
import assert from "node:assert/strict";

import {
  chooseEvidenceViewport,
  evaluateAssertNetwork,
  evaluateAssertText,
  evaluateAssertVisual,
  parseScrollValue,
  worstStepStatus,
} from "../src/lib/flow-actions.ts";

const measurement = {
  viewport: "desktop" as const,
  overflowPx: 0,
  offenderSelector: null,
  offenderTag: null,
  seriousAxe: 0,
  tapTargetViolations: 0,
};

const network = (status: number, url = "/api/x") => ({
  method: "GET",
  url,
  status,
  durationMs: 10,
});

test("scroll acepta top, bottom y píxeles", () => {
  assert.deepEqual(parseScrollValue("top"), { ok: true, offset: "top" });
  assert.deepEqual(parseScrollValue("BOTTOM"), { ok: true, offset: "bottom" });
  assert.deepEqual(parseScrollValue("240px"), { ok: true, offset: 240 });
  assert.deepEqual(parseScrollValue(" 240 "), { ok: true, offset: 240 });
});

test("scroll falla en vez de adivinar una dirección", () => {
  for (const value of ["", "  ", "abajo", "-10", "1e3px"]) {
    const result = parseScrollValue(value);
    assert.equal(result.ok, false, `«${value}» debería fallar`);
  }
});

test("OMITIDO no le gana a un paso que corrió", () => {
  assert.equal(worstStepStatus("OMITIDO", "OK"), "OK");
  assert.equal(worstStepStatus("OK", "OMITIDO"), "OK");
  assert.equal(worstStepStatus("OMITIDO", "ADVERTENCIA"), "ADVERTENCIA");
  assert.equal(worstStepStatus("OMITIDO", "FALLIDO"), "FALLIDO");
  assert.equal(worstStepStatus("OMITIDO", "OMITIDO"), "OMITIDO");
});

test("assert_text sin expected falla, no pasa en silencio", () => {
  assert.equal(evaluateAssertText("hola", "").pass, false);
  assert.equal(evaluateAssertText("hola", undefined).pass, false);
});

test("assert_text contiene por defecto y equals exige igualdad", () => {
  assert.equal(evaluateAssertText("total: 1210.00", "1210").pass, true);
  assert.equal(evaluateAssertText("total: 1210.00", "1211").pass, false);
  assert.equal(evaluateAssertText("  authenticated  ", "equals:authenticated").pass, true);
  assert.equal(evaluateAssertText("authenticated ", "equals:authenticated").pass, true);
  assert.equal(evaluateAssertText("no autenticado", "equals:authenticated").pass, false);
});

test("assert_text con prefijo vacío falla", () => {
  assert.equal(evaluateAssertText("hola", "contains:").pass, false);
  assert.equal(evaluateAssertText("hola", "equals:").pass, false);
});

test("assert_network no-errors solo mira los fallos del propio sitio", () => {
  const clean = { events: [network(200)], failures: [] };
  assert.equal(evaluateAssertNetwork(clean, "no-errors").pass, true);

  const broken = { events: [network(200), network(403)], failures: [network(403)] };
  assert.equal(evaluateAssertNetwork(broken, "no-errors").pass, false);
});

test("assert_network status y count", () => {
  const observed = { events: [network(200), network(404)], failures: [network(404)] };
  assert.equal(evaluateAssertNetwork(observed, "status:404").pass, true);
  assert.equal(evaluateAssertNetwork(observed, "status:500").pass, false);
  assert.equal(evaluateAssertNetwork(observed, "count:2").pass, true);
  assert.equal(evaluateAssertNetwork(observed, "count:3").pass, false);
});

test("assert_network no entiende una expresión y falla", () => {
  const observed = { events: [network(200)], failures: [] };
  assert.equal(evaluateAssertNetwork(observed, "todo bien").pass, false);
  assert.equal(evaluateAssertNetwork(observed, "").pass, false);
});

test("assert_visual sin medición previa falla", () => {
  assert.equal(evaluateAssertVisual(undefined, "overflow=0").pass, false);
});

test("assert_visual overflow y axe", () => {
  assert.equal(evaluateAssertVisual(measurement, "overflow=0").pass, true);
  assert.equal(evaluateAssertVisual({ ...measurement, overflowPx: 82 }, "overflow=0").pass, false);
  assert.equal(evaluateAssertVisual(measurement, "axe=0").pass, true);
  assert.equal(evaluateAssertVisual({ ...measurement, seriousAxe: 2 }, "axe=0").pass, false);
});

test("assert_visual targets solo se acepta con el tamaño que se mide", () => {
  assert.equal(evaluateAssertVisual(measurement, "targets>=24").pass, true);
  assert.equal(evaluateAssertVisual({ ...measurement, tapTargetViolations: 3 }, "targets>=24").pass, false);
  assert.equal(evaluateAssertVisual(measurement, "targets>=44").pass, false);
});

test("assert_visual falla si axe no se corrió", () => {
  const skipped = { ...measurement, axeSkipped: true };
  assert.equal(evaluateAssertVisual(skipped, "axe=0").pass, false);
});

test("assert_visual no entiende una expresión y falla", () => {
  assert.equal(evaluateAssertVisual(measurement, "se ve bien").pass, false);
  assert.equal(evaluateAssertVisual(measurement, "").pass, false);
});

test("la evidencia sigue al viewport que produjo el defecto", () => {
  assert.equal(
    chooseEvidenceViewport({ stepViewport: "desktop", desktopOverflowPx: 0, mobileOverflowPx: 0 }),
    "desktop"
  );
  assert.equal(
    chooseEvidenceViewport({ stepViewport: "mobile", desktopOverflowPx: 0, mobileOverflowPx: 0 }),
    "mobile"
  );
});

test("sin paso, la evidencia sigue al viewport con más overflow", () => {
  assert.equal(
    chooseEvidenceViewport({ stepViewport: null, desktopOverflowPx: 144, mobileOverflowPx: 0 }),
    "desktop"
  );
  assert.equal(
    chooseEvidenceViewport({ stepViewport: null, desktopOverflowPx: 0, mobileOverflowPx: 82 }),
    "mobile"
  );
  assert.equal(
    chooseEvidenceViewport({ stepViewport: null, desktopOverflowPx: 0, mobileOverflowPx: 0 }),
    "mobile"
  );
});
