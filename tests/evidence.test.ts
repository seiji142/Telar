import { test } from "node:test";
import assert from "node:assert/strict";

import {
  auditEvidenceFrom,
  evidenceTargetsFromAudit,
  evidenceTargetsFromDiscovery,
  evidenceTargetsFromSteps,
  findingEvidenceFrom,
  findingEvidenceUrl,
  mergeEvidenceTargets,
} from "../src/lib/discovery/evidence.ts";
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

const discoveryItem = (overrides: Record<string, unknown> = {}) => ({
  selector: "#buy",
  stepId: "disc-focus-buy-cover",
  kind: "focus" as const,
  source: "covered-control" as const,
  viewport: "desktop" as const,
  outcome: "tested" as const,
  finding: true,
  offenderSelector: ".overlay",
  ...overrides,
});

test("el reporte conserva los dos viewports aunque los pasos los fusionen", () => {
  const targets = evidenceTargetsFromDiscovery({
    tested: 2,
    noEffect: 0,
    cut: 0,
    budgetExhausted: false,
    remaining: 0,
    items: [
      discoveryItem(),
      discoveryItem({ viewport: "mobile" }),
      discoveryItem({ stepId: "disc-tab-1", finding: false, offenderSelector: null }),
      // Old rows have no step id: no file name, no evidence.
      discoveryItem({ stepId: undefined }),
    ],
  });

  assert.deepEqual(
    targets.map((target) => `${target.stepId}:${target.viewport}`),
    ["disc-focus-buy-cover:desktop", "disc-focus-buy-cover:mobile"]
  );
});

test("los blancos se deduplican por paso y viewport, gana el primero", () => {
  const merged = mergeEvidenceTargets(
    [{ stepId: "disc-a", viewport: "desktop", selectors: ["#a"] }],
    [
      { stepId: "disc-a", viewport: "desktop", selectors: ["#otro"] },
      { stepId: "disc-a", viewport: "mobile", selectors: ["#a"] },
    ],
    undefined
  );

  assert.equal(merged.length, 2);
  assert.deepEqual(merged[0].selectors, ["#a"]);
});

test("un blanco mobile usa la fila fusionada del paso y no se pierde", () => {
  const before = [step()];
  const targets = [
    { stepId: "disc-hover-cart", viewport: "mobile" as const, selectors: ["#buy"] },
  ];
  const evidence = findingEvidenceFrom({ targets, before, after: before, flowId: 9 });

  assert.equal(evidence.length, 1);
  assert.equal(evidence[0].viewport, "mobile");
  assert.equal(evidence[0].label, "Hover descubierto #buy");
});

test("un hallazgo que dejó de reproducirse se marca resuelto", () => {
  const before = [step()];
  const after = [{ ...step({ status: "OMITIDO" }), skipReason: "absent" as const }];

  const evidence = findingEvidenceFrom({
    targets: evidenceTargetsFromSteps(before),
    before,
    after,
    flowId: 3,
  });

  assert.equal(evidence[0].afterStatus, "OMITIDO");
  assert.equal(evidence[0].resolved, true);
});

const tapOffender = (overrides: Record<string, unknown> = {}) => ({
  selector: "#accept",
  widthPx: 83,
  heightPx: 21,
  tag: "button",
  ...overrides,
});

const axeViolation = (overrides: Record<string, unknown> = {}) => ({
  ruleId: "scrollable-region-focusable",
  selector: "#list",
  description: "Scrollable region must have keyboard access",
  failureSummary: "Element should be focusable",
  impact: "serious" as const,
  viewport: "desktop" as const,
  wcagTags: ["wcag2a"],
  helpUrl: "https://dequeuniversity.com/rules/axe/4.14/scrollable-region-focusable",
  ...overrides,
});

test("un hallazgo de auditoría es un blanco de captura con su propio id", () => {
  const targets = evidenceTargetsFromAudit({
    tapTargetOffenders: [tapOffender()],
    axeViolations: [axeViolation(), axeViolation({ viewport: "mobile" })],
  });

  assert.deepEqual(
    targets.map((target) => `${target.stepId}:${target.viewport}`),
    [
      "tap-accept:mobile",
      "axe-scrollable-region-focusable-list:desktop",
      "axe-scrollable-region-focusable-list:mobile",
    ]
  );
  assert.deepEqual(targets[0].selectors, ["#accept"]);
});

test("una violación axe 'both' se fotografía en los dos viewports", () => {
  const targets = evidenceTargetsFromAudit({
    tapTargetOffenders: [],
    axeViolations: [axeViolation({ viewport: "both" })],
  });
  assert.deepEqual(
    targets.map((target) => target.viewport),
    ["desktop", "mobile"]
  );
});

test("el par de un hallazgo de auditoría se marca resuelto cuando desaparece", () => {
  const before = { tapTargetOffenders: [tapOffender()], axeViolations: [] };
  const after = { tapTargetOffenders: [], axeViolations: [] };
  const targets = evidenceTargetsFromAudit(before);

  const evidence = auditEvidenceFrom({
    targets,
    before,
    after,
    flowId: 12,
    afterCaptured: () => true,
  });

  assert.equal(evidence.length, 1);
  assert.equal(evidence[0].resolved, true);
  assert.equal(evidence[0].afterStatus, "absent");
  assert.equal(evidence[0].label, "Tap target #accept (83×21px)");
  assert.equal(evidence[0].beforeUrl, findingEvidenceUrl(12, "before", "tap-accept", "mobile"));
  assert.equal(evidence[0].afterUrl, findingEvidenceUrl(12, "after", "tap-accept", "mobile"));
});

test("un hallazgo de auditoría que sigue igual no se declara resuelto", () => {
  const before = { tapTargetOffenders: [tapOffender()], axeViolations: [axeViolation()] };
  const targets = evidenceTargetsFromAudit(before);

  const evidence = auditEvidenceFrom({ targets, before, after: before, flowId: 12 });

  assert.equal(evidence.length, 2);
  assert.ok(evidence.every((item) => item.resolved === false));
  assert.ok(evidence.every((item) => item.afterUrl));
});

test("un blanco de probe no se cuela en la evidencia de auditoría", () => {
  const evidence = auditEvidenceFrom({
    targets: [{ stepId: "disc-hover-cart", viewport: "desktop", selectors: ["#buy"] }],
    before: { tapTargetOffenders: [], axeViolations: [] },
    after: { tapTargetOffenders: [], axeViolations: [] },
    flowId: 1,
  });
  assert.equal(evidence.length, 0);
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
