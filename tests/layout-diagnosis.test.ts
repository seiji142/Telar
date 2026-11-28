import { test } from "node:test";
import assert from "node:assert/strict";

import { findLayoutRoot, type LayoutFile } from "../src/lib/layout-diagnosis.ts";

function file(filePath: string, language: string, content: string): LayoutFile {
  return { filePath, language, content };
}

test("encuentra la regla del selector aunque no tenga width fijo", () => {
  const files = [
    file(
      "ui/app.css",
      "css",
      [".button { padding: 6px; }", "header {", "  display: flex;", "  align-items: center;", "}", "button { padding: 4px; }"].join("\n")
    ),
  ];

  assert.deepEqual(findLayoutRoot(files, { selector: "header", tag: "header" }), {
    filePath: "ui/app.css",
    line: 2,
    snippet: "header {",
  });
});

test("prioriza el contenedor sobre un botón sin regla de ancho", () => {
  const files = [
    file("ui/app.css", "css", ["button { padding: 4px; }", "#tree {", "  width: 260px;", "}"].join("\n")),
  ];

  assert.deepEqual(findLayoutRoot(files, { selector: "#tree", tag: "div" }), {
    filePath: "ui/app.css",
    line: 2,
    snippet: "#tree {",
  });
});

test("si ningún selector coincide, apunta a la primera hoja de estilos involucrada", () => {
  const files = [
    file("ui/app.js", "javascript", "console.log('app');"),
    file("ui/app.css", "css", ["", "/* layout */", "body { margin: 0; }"].join("\n")),
  ];

  assert.deepEqual(findLayoutRoot(files, { selector: "button", tag: "button" }), {
    filePath: "ui/app.css",
    line: 3,
    snippet: "body { margin: 0; }",
  });
});

test("sin CSS, busca el elemento en HTML o JSX", () => {
  const files = [file("ui/index.html", "html", ["<!doctype html>", "<main>", "  <header>", "</main>"].join("\n"))];

  assert.deepEqual(findLayoutRoot(files, { selector: "header", tag: "header" }), {
    filePath: "ui/index.html",
    line: 3,
    snippet: "<header>",
  });
});

test("un tag genérico repetido no se confunde con el primer elemento del HTML", () => {
  const files = [
    file("ui/index.html", "html", ["<div id=\"first\">", "<div id=\"second\">", "</div>"].join("\n")),
    file("ui/app.css", "css", "body { margin: 0; }"),
  ];

  assert.deepEqual(findLayoutRoot(files, { selector: "div", tag: "div" }), {
    filePath: "ui/app.css",
    line: 1,
    snippet: "body { margin: 0; }",
  });
});

test("sin offender no inventa un archivo raíz", () => {
  assert.equal(findLayoutRoot([file("ui/app.css", "css", "body { margin: 0; }")], null), null);
});
