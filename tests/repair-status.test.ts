import { test } from "node:test";
import assert from "node:assert/strict";

import { failingChecks, repairStatusFor } from "../src/lib/repair-status.ts";

const base = { flowStatus: "ADVERTENCIA" as const, patches: 1, resolvedFindings: 0, failingChecksBefore: 0, failingChecksAfter: 0, checksMeasured: true };

test("sin parche aplicado la corrida es un fallo, aunque el flujo ya estuviera OK", () => {
  assert.equal(repairStatusFor({ ...base, patches: 0, flowStatus: "OK" }), "failed");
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

test("una auditoría ausente no inventa mejoras ni fallos", () => {
  assert.equal(failingChecks(undefined), 0);
  assert.equal(failingChecks(null), 0);
  assert.equal(failingChecks({}), 0);
  assert.equal(failingChecks({ mobileAudit: { checks: [{ pass: true }, { pass: false }, { pass: false }] } }), 2);
});
