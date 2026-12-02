import { test } from "node:test";
import assert from "node:assert/strict";

import { describeSignals, signalDelta } from "../src/lib/discovery/signals.ts";

test("solo el crecimiento de los contadores se le atribuye al probe", () => {
  const delta = signalDelta({ errors: 3, failures: 1 }, { errors: 5, failures: 2 });
  assert.deepEqual(delta, { errors: 2, failures: 1 });
});

test("un probe sin errores nuevos no reporta nada", () => {
  const delta = signalDelta({ errors: 5, failures: 2 }, { errors: 5, failures: 2 });
  assert.deepEqual(delta, { errors: 0, failures: 0 });
  assert.equal(describeSignals(delta), null);
});

test("un contador que baja no produce un delta negativo", () => {
  // Counters are cumulative per viewport: a reload resets them, and trusting a
  // negative number would hide the finding.
  assert.deepEqual(signalDelta({ errors: 4, failures: 2 }, { errors: 1, failures: 0 }), { errors: 0, failures: 0 });
});

test("sin señales disponibles no se inventa un hallazgo", () => {
  assert.deepEqual(signalDelta(undefined, { errors: 9, failures: 9 }), { errors: 0, failures: 0 });
  assert.deepEqual(signalDelta({ errors: 0, failures: 0 }, undefined), { errors: 0, failures: 0 });
});

test("el hallazgo dice qué pasó y cuántas veces", () => {
  const text = describeSignals({ errors: 2, failures: 1 });
  assert.match(text ?? "", /2 error/);
  assert.match(text ?? "", /1 request/);
});
