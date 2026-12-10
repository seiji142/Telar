import { test } from "node:test";
import assert from "node:assert/strict";

import { recheckProbe, targetProbe } from "../src/lib/discovery/recheck.ts";

const measurement = (overflowPx: number) => ({
  viewport: "desktop" as const,
  overflowPx,
  offenderSelector: ".tooltip",
  offenderTag: "span",
  seriousAxe: 0,
  tapTargetViolations: 0,
});

const step = (id: string, status: "OK" | "ADVERTENCIA" | "FALLIDO" | "OMITIDO", overflowPx: number, origin: "discovered" | "declared" = "discovered") => ({
  id,
  order: 1,
  action: "hover" as const,
  selector: ".row",
  selectorStrategy: "css" as const,
  label: id,
  value: "",
  status,
  durationMs: 10,
  origin,
  probe: { kind: "hover" as const, source: "css-hover" as const },
  measurement: measurement(overflowPx),
});

test("el probe objetivo es el hallazgo descubierto con más overflow", () => {
  const steps = [
    step("decl-arriba", "ADVERTENCIA", 900, "declared"),
    step("disc-hover-row", "ADVERTENCIA", 144),
    step("disc-scroll-list", "FALLIDO", 320),
    step("disc-ok", "OK", 0),
  ];

  // A declared step is the human's contract, not a probe: it is never the target.
  assert.equal(targetProbe(steps)?.id, "disc-scroll-list");
});

test("sin hallazgos descubiertos no hay probe objetivo", () => {
  assert.equal(targetProbe([step("disc-ok", "OK", 0)]), null);
  assert.equal(targetProbe(undefined), null);
});

test("la re-medición empareja por id y dice si quedó resuelto", () => {
  const before = step("disc-hover-row", "ADVERTENCIA", 144);
  const after = [
    { ...step("disc-hover-row", "OK", 0) },
    step("disc-scroll-list", "ADVERTENCIA", 320),
  ];

  const recheck = recheckProbe(before, after);
  assert.ok(recheck);
  assert.equal(recheck.stepId, "disc-hover-row");
  assert.equal(recheck.beforeStatus, "ADVERTENCIA");
  assert.equal(recheck.afterStatus, "OK");
  assert.equal(recheck.beforeOverflowPx, 144);
  assert.equal(recheck.afterOverflowPx, 0);
  assert.equal(recheck.resolved, true);

  // Another probe still failing does not make this one unresolved.
  assert.equal(recheck.kind, "hover");
});

test("un probe que desaparece no se declara resuelto", () => {
  const before = step("disc-hover-row", "ADVERTENCIA", 144);
  const recheck = recheckProbe(before, [step("disc-otro", "OK", 0)]);

  assert.ok(recheck);
  assert.equal(recheck.afterStatus, "absent");
  assert.equal(recheck.resolved, false);
  assert.equal(recheckProbe(null, []), null);
});

test("un probe que dejó de reproducirse sí cuenta como resuelto", () => {
  const before = step("disc-focus-buy-cover", "ADVERTENCIA", 0);
  const after = [{ ...step("disc-focus-buy-cover", "OMITIDO", 0), skipReason: "absent" as const }];

  const recheck = recheckProbe(before, after);
  assert.ok(recheck);
  assert.equal(recheck.afterStatus, "OMITIDO");
  assert.equal(recheck.notReproduced, true);
  // The finding is gone; calling it "still failing" reported a fix as a failure.
  assert.equal(recheck.resolved, true);
});

test("un probe que existe pero no se pudo aplicar no se declara resuelto", () => {
  // The control is on the page and the action failed (covered, timeout). Reading
  // that as "resolved" was the false green this reason exists to kill.
  const before = step("disc-hover-row", "ADVERTENCIA", 144);
  const after = [{ ...step("disc-hover-row", "OMITIDO", 0), skipReason: "unactionable" as const }];

  const recheck = recheckProbe(before, after);
  assert.ok(recheck);
  assert.equal(recheck.afterStatus, "OMITIDO");
  assert.equal(recheck.notReproduced, false);
  assert.equal(recheck.resolved, false);
});

test("un prior que solo quedó fuera del tope tampoco se declara resuelto", () => {
  const before = step("disc-hover-row", "ADVERTENCIA", 144);
  const after = [{ ...step("disc-hover-row", "OMITIDO", 0), skipReason: "unverified" as const }];

  const recheck = recheckProbe(before, after);
  assert.ok(recheck);
  assert.equal(recheck.notReproduced, false);
  assert.equal(recheck.resolved, false);
});
