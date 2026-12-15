import { test } from "node:test";
import assert from "node:assert/strict";

import { axeTargets, fileSelectors, selectorValue, type AxeViolationLike, type FileSelectors } from "../src/lib/axe-targets.ts";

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
    {
      filePath: "index.html",
      extractedSelectors: [{ selector: "#list", line: 14, strategy: "id", element: "div" } as never],
      content: "<div id=\"list\"></div>",
    },
    { filePath: "app.js" },
  ]);
  assert.deepEqual(indexed, [
    { filePath: "index.html", selectors: [{ selector: "#list", line: 14 }], content: "<div id=\"list\"></div>" },
    { filePath: "app.js", selectors: [], content: undefined },
  ]);
});

test("una clase se resuelve por el texto del archivo y la hoja de estilos gana", () => {
  const withContent: FileSelectors[] = [
    { filePath: "style.css", selectors: [], content: ".price {\n  color: #999;\n  background: #fff;\n}" },
    { filePath: "page.html", selectors: [], content: "<span class=\"price\">$10</span>" },
  ];
  // La clase está en la regla y en el markup; el color se decide en la hoja.
  const [target] = axeTargets(
    [
      {
        ruleId: "color-contrast",
        selector: ".price",
        description: "Elements must meet minimum color contrast ratio thresholds",
        impact: "serious",
        failureSummary: "Fix any of the following: Element has insufficient color contrast of 2.8",
      },
    ],
    withContent
  );
  assert.equal(target.filePath, "style.css");
  assert.equal(target.line, 1);
  assert.equal(target.ruleId, "color-contrast");
});

test("una clase que solo vive en el markup resuelve a ese archivo", () => {
  const files: FileSelectors[] = [
    { filePath: "page.html", selectors: [], content: "<span class=\"price\">$10</span>" },
  ];
  const [target] = axeTargets(
    [{ ruleId: "color-contrast", selector: ".price", description: "contrast" }],
    files
  );
  assert.equal(target.filePath, "page.html");
});

test("una clase presente en dos archivos no elige ninguno", () => {
  const files: FileSelectors[] = [
    { filePath: "a.css", selectors: [], content: ".price { color: #999; }" },
    { filePath: "b.css", selectors: [], content: ".price { color: #888; }" },
  ];
  const [target] = axeTargets(
    [{ ruleId: "color-contrast", selector: ".price", description: "contrast" }],
    files
  );
  assert.equal(target.filePath, undefined);
});

test("una cadena con descendencia busca el token de clase final", () => {
  const files: FileSelectors[] = [
    { filePath: "style.css", selectors: [], content: "main > p.price {\n  color: #aaa;\n}" },
  ];
  const [target] = axeTargets(
    [{ ruleId: "color-contrast", selector: "main > p.price", description: "contrast" }],
    files
  );
  assert.equal(target.filePath, "style.css");
  assert.equal(target.line, 1);
});
