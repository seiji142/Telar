import { test } from "node:test";
import assert from "node:assert/strict";

import { failingChecks, repairStatusFor } from "../src/lib/repair-status.ts";

const base = { flowStatus: "ADVERTENCIA" as const, patches: 1, resolvedFindings: 0, failingChecksBefore: 0, failingChecksAfter: 0, checksMeasured: true, targetsAtStart: 1 };

test("sin parche aplicado y con blancos, la corrida es un fallo", () => {
  assert.equal(repairStatusFor({ ...base, patches: 0, targetsAtStart: 2 }), "failed");
});

test("un flujo sin blancos no es un fallo: es una corrida sin cambios", () => {
  // FLW-01: 0 hallazgos, 0 checks fallidos, solo ruido del servidor de desarrollo.
  assert.equal(repairStatusFor({ ...base, patches: 0, targetsAtStart: 0 }), "no_changes");
});

test("flujo OK y un parche es verificado", () => {
  assert.equal(repairStatusFor({ ...base, flowStatus: "OK" }), "verified");
});

test("un hallazgo descubierto resuelto alcanza para parcial", () => {
  assert.equal(repairStatusFor({ ...base, resolvedFindings: 1 }), "partial");
});

test("una auditoría que dejó de fallar también es trabajo, no un fallo", () => {
  // El caso medido: el target de 16x16 pasó a 24x24 y el flujo siguió en
  // ADVERTENCIA por ruido de consola. Decir "failed" contradecía la pantalla.
  assert.equal(repairStatusFor({ ...base, failingChecksBefore: 1, failingChecksAfter: 0 }), "partial");
});

test("una auditoría sin medir no puede reclamar una mejora", () => {
  // La verificación cayó al heurístico: sus checks son verdes por construcción,
  // así que compararlos reportaría una mejora que nadie midió.
  assert.equal(
    repairStatusFor({ ...base, failingChecksBefore: 1, failingChecksAfter: 0, checksMeasured: false }),
    "failed"
  );
});

test("si nada mejoró, el parche no alcanzó", () => {
  assert.equal(repairStatusFor({ ...base, failingChecksBefore: 2, failingChecksAfter: 2 }), "failed");
});

test("una corrida cortada por presupuesto es parcial, no un fallo del agente", () => {
  // Aplicó algo y no pudo terminar: el veredicto es sobre el parche, no sobre
  // cuánto se pudo gastar.
  assert.equal(repairStatusFor({ ...base, budgetExhausted: true }), "partial");
});

test("un flujo en OK sigue siendo verificado aunque el presupuesto se haya agotado", () => {
  assert.equal(repairStatusFor({ ...base, flowStatus: "OK", budgetExhausted: true }), "verified");
});

test("sin parche, el presupuesto agotado no convierte un fallo en parcial", () => {
  assert.equal(repairStatusFor({ ...base, patches: 0, targetsAtStart: 2, budgetExhausted: true }), "failed");
});

test("una auditoría ausente no inventa mejoras ni fallos", () => {
  assert.equal(failingChecks(undefined), 0);
  assert.equal(failingChecks(null), 0);
  assert.equal(failingChecks({}), 0);
  assert.equal(failingChecks({ mobileAudit: { checks: [{ pass: true }, { pass: false }, { pass: false }] } }), 2);
});
