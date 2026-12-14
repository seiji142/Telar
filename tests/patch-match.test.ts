import { test } from "node:test";
import assert from "node:assert/strict";

import { locatePatchBlock } from "../src/lib/patch-match.ts";

const CRLF = ".late {\r\n  display: none;\r\n  width: 1500px;\r\n}\r\n";
const LF = ".late {\n  display: none;\n  width: 1500px;\n}\n";

test("un bloque con los mismos finales de línea entra tal cual", () => {
  const match = locatePatchBlock(LF, ".late {\n  display: none;", ".late {\n  display: block;");
  assert.ok(match);
  assert.equal(match.index, 0);
  assert.equal(match.replacement, ".late {\n  display: block;");
});

test("el bloque LF del modelo coincide con un archivo CRLF", () => {
  // Medido en :3300: el modelo escribe \n, el checkout Windows tiene \r\n, y el
  // parche se rechazaba por "sin coincidencia exacta" sobre las líneas correctas.
  const search = ".late {\n  display: none;\n  width: 1500px;\n}";
  const match = locatePatchBlock(CRLF, search, ".late {\n  display: none;\n  width: 100%;\n}");

  assert.ok(match, "debería encontrar el bloque");
  assert.equal(match.length, ".late {\r\n  display: none;\r\n  width: 1500px;\r\n}".length);
  assert.equal(match.replacement, ".late {\r\n  display: none;\r\n  width: 100%;\r\n}");
});

test("aplicar el parche deja el archivo con su propio final de línea", () => {
  const search = ".late {\n  display: none;\n  width: 1500px;\n}";
  const replace = ".late {\n  display: none;\n  width: 100%;\n}";
  const match = locatePatchBlock(CRLF, search, replace);
  assert.ok(match);
  const after = CRLF.slice(0, match.index) + match.replacement + CRLF.slice(match.index + match.length);

  assert.equal(after, ".late {\r\n  display: none;\r\n  width: 100%;\r\n}\r\n");
  assert.equal(after.includes("\n") && after.replace(/\r\n/g, "").includes("\n"), false, "no quedan LF sueltos");
});

test("una regla de una línea que no coincide sigue sin coincidir", () => {
  assert.equal(locatePatchBlock(CRLF, ".late { color: red; }", ".late { color: blue; }"), null);
});

test("un bloque vacío no coincide con nada", () => {
  assert.equal(locatePatchBlock(CRLF, "", "x"), null);
});
