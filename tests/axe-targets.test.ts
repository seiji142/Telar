import { test } from "node:test";
import assert from "node:assert/strict";

import { axeTargets, fileSelectors, selectorValue, type AxeViolationLike } from "../src/lib/axe-targets.ts";

const violation = (overrides: Partial<AxeViolationLike> = {}): AxeViolationLike => ({
  ruleId: "scrollable-region-focusable",
  selector: "#list",
  description: "Scrollable region must have keyboard access",
  impact: "serious",
  failureSummary: "Element should be focusable",
  viewport: "desktop",
  ...overrides,
});

const files = [
  { filePath: "index.html", selectors: [{ selector: '[data-testid="list"]', line: 14 }] },
  { filePath: "style.css", selectors: [] },
];

test("el valor del selector es el mismo para id y data-testid", () => {
  assert.equal(selectorValue("#list"), "list");
  assert.equal(selectorValue('[data-testid="list"]'), "list");
  assert.equal(selectorValue("[id='list']"), "list");
  assert.equal(selectorValue(".scroller"), null);
});

test("una violación axe se resuelve al archivo y la línea del elemento", () => {
  const [target] = axeTargets([violation()], files);
  assert.equal(target.kind, "a11y");
  assert.equal(target.selector, "#list");
  assert.equal(target.filePath, "index.html");
  assert.equal(target.line, 14);
  assert.equal(target.ruleId, "scrollable-region-focusable");
  assert.match(target.label, /scrollable-region-focusable/);
});

test("desktop y mobile del mismo defecto son un solo blanco", () => {
  const targets = axeTargets([violation(), violation({ viewport: "mobile" })], files);
  assert.equal(targets.length, 1);
});

test("dos reglas sobre el mismo elemento son dos blancos", () => {
  const targets = axeTargets(
    [violation(), violation({ ruleId: "nested-interactive", description: "Interactive controls must not be nested" })],
    files
  );
  assert.equal(targets.length, 2);
});

test("sin coincidencia única no se inventa el archivo", () => {
  const ambiguous = [
    { filePath: "a.html", selectors: [{ selector: '[data-testid="list"]', line: 3 }] },
    { filePath: "b.html", selectors: [{ selector: '[id="list"]', line: 9 }] },
  ];
  const [target] = axeTargets([violation()], ambiguous);
  assert.equal(target.filePath, undefined);
  assert.equal(target.line, undefined);
});

test("una coincidencia exacta gana sobre una por valor", () => {
  const both = [
    { filePath: "a.html", selectors: [{ selector: '[data-testid="list"]', line: 3 }] },
    { filePath: "b.html", selectors: [{ selector: "#list", line: 9 }] },
  ];
  const [target] = axeTargets([violation()], both);
  assert.equal(target.filePath, "b.html");
  assert.equal(target.line, 9);
});

test("un selector sin valor comparable queda sin archivo", () => {
  const [target] = axeTargets([violation({ selector: ".scroller > div" })], files);
  assert.equal(target.filePath, undefined);
});

test("los archivos del proyecto se indexan por su selector extraído", () => {
  const indexed = fileSelectors([
    { filePath: "index.html", extractedSelectors: [{ selector: "#list", line: 14, strategy: "id", element: "div" } as never] },
    { filePath: "app.js" },
  ]);
  assert.deepEqual(indexed, [
    { filePath: "index.html", selectors: [{ selector: "#list", line: 14 }] },
    { filePath: "app.js", selectors: [] },
  ]);
});
