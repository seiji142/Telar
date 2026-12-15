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

test("una violación axe es un blanco aunque no sea un paso ni un tap target", () => {
  // I-23: el flujo quedaba en ADVERTENCIA con 0 blancos y el panel decía
  // "sin fallos por reparar".
  const targets = remainingTargets({
    steps: [],
    diagnostics: {
      axeViolations: [
        {
          ruleId: "scrollable-region-focusable",
          selector: "#list",
          description: "Scrollable region must have keyboard access",
          impact: "serious" as const,
          failureSummary: "Element should be focusable",
          viewport: "desktop" as const,
          wcagTags: ["wcag2a"],
          helpUrl: "https://dequeuniversity.com/rules/axe/4.14/scrollable-region-focusable",
        },
        {
          ruleId: "scrollable-region-focusable",
          selector: "#list",
          description: "Scrollable region must have keyboard access",
          impact: "serious" as const,
          failureSummary: "Element should be focusable",
          viewport: "mobile" as const,
          wcagTags: ["wcag2a"],
          helpUrl: "https://dequeuniversity.com/rules/axe/4.14/scrollable-region-focusable",
        },
      ],
    },
    files: [{ filePath: "index.html", selectors: [{ selector: '[data-testid="list"]', line: 14 }] }],
  });

  assert.equal(targets.length, 1, "desktop y mobile son el mismo defecto");
  assert.equal(targets[0].selector, "#list");
  assert.equal(targets[0].kind, "a11y");
  assert.equal(targets[0].filePath, "index.html");
  assert.equal(targets[0].line, 14);
});

test("un error de consola con archivo resuelto es un blanco y se clasifica como lógica", () => {
  const targets = remainingTargets({
    steps: [],
    diagnostics: {
      consoleErrors: [
        {
          level: "error" as const,
          message: "TypeError: boom",
          source: "http://127.0.0.1:3320/app.js",
          line: 12,
        },
      ],
    },
    files: [{ filePath: "app.js", selectors: [] }],
  });

  assert.equal(targets.length, 1);
  assert.equal(targets[0].kind, "console");
  assert.equal(targets[0].filePath, "app.js");
  assert.equal(targets[0].line, 12);
});

test("un hallazgo de discovery y una violación axe del mismo selector son un blanco", () => {
  const targets = remainingTargets({
    steps: [step()],
    diagnostics: {
      discovery: report([item()]),
      axeViolations: [
        {
          ruleId: "scrollable-region-focusable",
          selector: "#buy",
          description: "Scrollable region must have keyboard access",
          impact: "serious" as const,
          failureSummary: "Element should be focusable",
          viewport: "desktop" as const,
          wcagTags: ["wcag2a"],
          helpUrl: "https://dequeuniversity.com/rules/axe/4.14/scrollable-region-focusable",
        },
      ],
    },
  });

  assert.equal(targets.length, 1, "el dedupe por selector manda");
  assert.equal(targets[0].kind, "focus");
});
