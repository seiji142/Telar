import { test } from "node:test";
import assert from "node:assert/strict";

import { evidenceTargetsFromSteps, findingEvidenceFrom, findingEvidenceUrl } from "../src/lib/discovery/evidence.ts";
import { findingFileName, findingsDirectory } from "../src/lib/screens.ts";

const step = (overrides: Record<string, unknown> = {}) => ({
  id: "disc-hover-cart",
  order: 1,
  action: "hover" as const,
  selector: "#buy",
  selectorStrategy: "css" as const,
  label: "Hover descubierto #buy",
  value: "",
  status: "ADVERTENCIA" as const,
  durationMs: 10,
  origin: "discovered" as const,
  probe: { kind: "hover" as const, source: "css-hover" as const },
  measurement: {
    viewport: "desktop" as const,
    overflowPx: 0,
    offenderSelector: ".overlay",
    offenderTag: "div",
    seriousAxe: 0,
    tapTargetViolations: 0,
  },
  ...overrides,
});

test("los hallazgos descubiertos son los blancos de captura, con su offender", () => {
  const targets = evidenceTargetsFromSteps([
    step(),
    // Not a finding: nothing to photograph.
    step({ id: "disc-hover-ok", selector: ".ok", status: "OK" }),
    // A declared step is the human's contract, not a discovery finding.
    step({ id: "decl", origin: "declared" }),
    // A skipped probe is not a finding either.
    step({ id: "disc-omit", selector: ".gone", status: "OMITIDO" }),
    // Document scrolls have no element to crop.
    step({ id: "disc-scroll-doc", selector: "document", measurement: { ...step().measurement, offenderSelector: null } }),
  ]);

  assert.equal(targets.length, 1);
  assert.deepEqual(targets[0], {
    stepId: "disc-hover-cart",
    viewport: "desktop",
    selectors: ["#buy", ".overlay"],
  });
});

test("el mismo probe en dos viewports son dos blancos distintos", () => {
  const mobile = step({
    measurement: { ...step().measurement, viewport: "mobile" as const },
  });
  const all = evidenceTargetsFromSteps([step(), mobile]);
  assert.equal(all.length, 2);
  assert.equal(evidenceTargetsFromSteps([step(), mobile], "mobile")[0].viewport, "mobile");
});

test("el par antes/después se empareja por id y viewport", () => {
  const before = [step()];
  const after = [step({ id: "disc-hover-cart", status: "OK", measurement: { ...step().measurement, overflowPx: 0 } })];

  const evidence = findingEvidenceFrom({ targets: evidenceTargetsFromSteps(before), before, after, flowId: 42 });
  assert.equal(evidence.length, 1);
  assert.equal(evidence[0].beforeStatus, "ADVERTENCIA");
  assert.equal(evidence[0].afterStatus, "OK");
  assert.equal(evidence[0].beforeUrl, findingEvidenceUrl(42, "before", "disc-hover-cart", "desktop"));
  assert.ok(evidence[0].afterUrl);
  assert.equal(evidence[0].label, "Hover descubierto #buy");
});

test("un probe que desapareció no tiene captura posterior inventada", () => {
  const before = [step()];
  const evidence = findingEvidenceFrom({
    targets: evidenceTargetsFromSteps(before),
    before,
    after: [],
    flowId: 7,
  });

  assert.equal(evidence[0].afterStatus, "absent");
  assert.equal(evidence[0].afterUrl, null);
});

test("un hallazgo resuelto desaparece del flujo pero conserva su captura posterior", () => {
  const before = [step()];
  const evidence = findingEvidenceFrom({
    targets: evidenceTargetsFromSteps(before),
    before,
    after: [],
    flowId: 7,
    // The verification photographed the target even though the probe is gone.
    afterCaptured: () => true,
  });

  assert.equal(evidence[0].afterStatus, "absent");
  assert.equal(evidence[0].afterUrl, findingEvidenceUrl(7, "after", "disc-hover-cart", "desktop"));
});

test("el nombre del archivo incluye viewport y fase, y no escapa de la carpeta", () => {
  assert.equal(
    findingFileName("FLW-01", "disc-hover-cart", "desktop", "antes"),
    "flw-01-disc-hover-cart-desktop-antes.png"
  );
  assert.equal(
    findingFileName("FLW-01", "disc-hover-cart", "mobile"),
    "flw-01-disc-hover-cart-mobile.png"
  );
  // A selector-driven id cannot traverse out of the screens folder.
  assert.equal(findingFileName("FLW-01", "../..\\evil", "mobile"), "flw-01-evil-mobile.png");
  assert.ok(findingsDirectory(42).endsWith("findings"));
});
