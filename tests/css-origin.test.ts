import { test } from "node:test";
import assert from "node:assert/strict";

import { pickCssOrigin, type MatchedCssRule } from "../src/lib/css-origin.ts";

const files = [
  {
    filePath: "style.css",
    content: [".card {", "  padding: 8px;", "}", ".late {", "  width: 1500px;", "}"].join("\n"),
  },
];

const sheets = {
  "sheet-css": "http://127.0.0.1:3323/style.css",
  "sheet-bundle": "http://127.0.0.1:3323/_next/static/css/app.css",
};

const rule = (overrides: Partial<MatchedCssRule> = {}): MatchedCssRule => ({
  selectorText: ".late",
  properties: ["width"],
  styleSheetId: "sheet-css",
  startLine: 3,
  ...overrides,
});

test("una regla que coincide resuelve a su archivo y línea", () => {
  const origin = pickCssOrigin([rule()], sheets, files);
  assert.deepEqual(origin, { filePath: "style.css", line: 4, snippet: ".late {" });
});

test("una hoja compilada se ignora y gana la siguiente regla resoluble", () => {
  const origin = pickCssOrigin(
    [
      rule({ styleSheetId: "sheet-bundle", startLine: 0 }),
      rule({ startLine: 1 }),
    ],
    sheets,
    files
  );
  assert.ok(origin);
  assert.equal(origin.filePath, "style.css");
  assert.equal(origin.line, 2);
});

test("una regla que declara layout gana a una que solo pinta", () => {
  const origin = pickCssOrigin(
    [
      rule({ properties: ["color"], startLine: 1 }),
      rule({ properties: ["width"], startLine: 3 }),
    ],
    sheets,
    files
  );
  assert.ok(origin);
  assert.equal(origin.line, 4, "debe preferir la regla con width");
  assert.equal(origin.snippet, ".late {");
});

test("sin hoja conocida o sin reglas no se inventa origen", () => {
  assert.equal(pickCssOrigin([], sheets, files), null);
  assert.equal(pickCssOrigin([rule({ styleSheetId: undefined })], sheets, files), null);
  assert.equal(pickCssOrigin([rule({ styleSheetId: "desconocida" })], sheets, files), null);
});

test("una línea fuera de rango se recorta al archivo", () => {
  const origin = pickCssOrigin([rule({ startLine: 999 })], sheets, files);
  assert.ok(origin);
  assert.equal(origin.line, 6);
});

test("una regla universal no le gana a la clase que declara el ancho", () => {
  // Medido en :3300: `* { box-sizing: border-box }` ganaba por declarar una
  // propiedad de layout; la clase real del elemento es la culpable.
  const origin = pickCssOrigin(
    [
      rule({ selectorText: "*", properties: ["box-sizing"], startLine: 1 }),
      rule({ selectorText: ".late", properties: ["width"], startLine: 3 }),
    ],
    sheets,
    files
  );
  assert.ok(origin);
  assert.equal(origin.line, 4);
  assert.equal(origin.snippet, ".late {");
});
