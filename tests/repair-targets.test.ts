import { test } from "node:test";
import assert from "node:assert/strict";

import { remainingTargets } from "../src/lib/repair-targets.ts";

const step = (overrides: Record<string, unknown> = {}) => ({
  id: "disc-focus-buy-cover",
  order: 1,
  action: "inspect" as const,
  selector: "#buy",
  selectorStrategy: "css" as const,
  label: "Control tapado: #buy",
  value: "",
  status: "ADVERTENCIA" as const,
  durationMs: 10,
  origin: "discovered" as const,
  ...overrides,
});

const item = (overrides: Record<string, unknown> = {}) => ({
  selector: "#buy",
  stepId: "disc-focus-buy-cover",
  kind: "focus" as const,
  source: "covered-control" as const,
  viewport: "desktop" as const,
  outcome: "tested" as const,
  finding: true,
  offenderSelector: ".overlay",
  filePath: "style.css",
  line: 24,
  ...overrides,
});

const report = (items: unknown[]) => ({
  tested: items.length,
  noEffect: 0,
  cut: 0,
  budgetExhausted: false,
  remaining: 0,
  items: items as never[],
});

test("un hallazgo pendiente lleva su archivo y línea", () => {
  const targets = remainingTargets({
    steps: [step()],
    diagnostics: { discovery: report([item()]) },
  });

  assert.deepEqual(targets, [
    { label: "Control tapado: #buy", selector: "#buy", filePath: "style.css", line: 24, kind: "focus" },
  ]);
});

test("el tap target viaja con el elemento que falla, no solo con el conteo", () => {
  const targets = remainingTargets({
    steps: [],
    diagnostics: {
      tapTargetOffenders: [
        { selector: "#safe", widthPx: 83, heightPx: 21, tag: "button", filePath: "index.html", line: 31 },
      ],
    },
  });

  assert.equal(targets.length, 1);
  assert.equal(targets[0].selector, "#safe");
  assert.match(targets[0].label, /83×21px/);
  assert.equal(targets[0].line, 31);
  assert.equal(targets[0].kind, "tap-target");
});

test("el mismo selector en desktop y mobile es un solo blanco", () => {
  const targets = remainingTargets({
    steps: [step()],
    diagnostics: {
      discovery: report([item(), item({ viewport: "mobile" })]),
    },
  });

  assert.equal(targets.length, 1);
});

test("un paso fallido sin reporte también es blanco", () => {
  const targets = remainingTargets({
    steps: [step({ id: "s2", origin: "declared", selector: ".save", label: "Guardar" })],
    diagnostics: {},
  });

  assert.deepEqual(targets, [{ label: "Guardar", selector: ".save", kind: "step" }]);
});
