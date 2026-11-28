import { test } from "node:test";
import assert from "node:assert/strict";

import {
  collectImportedFiles,
  extractHtmlReferences,
  planRouteInvolvement,
  resolveHtmlReference,
  type ScannedFile,
} from "../src/lib/project-scanner.ts";

function file(filePath: string, content: string, route = "/", isRouteFile = false): ScannedFile {
  return {
    filePath,
    language: filePath.endsWith(".css") ? "css" : filePath.endsWith(".html") ? "html" : "ts",
    route,
    content,
    bytes: content.length,
    isRouteFile,
  };
}

test("extrae el href de un stylesheet y el src de un script", () => {
  const html = `<link rel="stylesheet" href="app.css"><script src="app.js"></script>`;
  assert.deepEqual(extractHtmlReferences(html).sort(), ["app.css", "app.js"]);
});

test("ignora CDNs, data URIs y anclas", () => {
  const html = `
    <link rel="stylesheet" href="https://cdn.example.com/x.css">
    <script src="//cdn.example.com/y.js"></script>
    <img src="data:image/png;base64,AAA">
    <a href="#top">arriba</a>`;
  assert.deepEqual(extractHtmlReferences(html), []);
});

test("resuelve una referencia relativa al archivo HTML, no a la raíz", () => {
  const known = new Set(["ui/index.html", "ui/app.css", "ui/app.js"]);
  assert.equal(resolveHtmlReference("ui/index.html", "app.css", known), "ui/app.css");
  assert.equal(resolveHtmlReference("ui/index.html", "./app.js", known), "ui/app.js");
});

test("no inventa un archivo que no está en el proyecto", () => {
  const known = new Set(["ui/index.html"]);
  assert.equal(resolveHtmlReference("ui/index.html", "missing.css", known), null);
});

test("quita el query string y el hash de la referencia", () => {
  const known = new Set(["ui/index.html", "ui/app.css"]);
  assert.equal(resolveHtmlReference("ui/index.html", "app.css?v=3#x", known), "ui/app.css");
});

test("un HTML arrastra su CSS y su JS al flujo", () => {
  const files = [
    file(
      "ui/index.html",
      `<link rel="stylesheet" href="app.css"><script src="app.js"></script><main><textarea id="task"></textarea></main>`,
      "/",
      true
    ),
    file("ui/app.css", "body{color:red}", "/"),
    file("ui/app.js", "document.title='x'", "/"),
  ];
  const involved = collectImportedFiles("ui/index.html", files);
  assert.deepEqual(involved.sort(), ["ui/app.css", "ui/app.js"]);
});

test("el plan de una ruta HTML incluye su hoja de estilos", () => {
  const files = [
    file("ui/index.html", `<link rel="stylesheet" href="app.css">`, "/", true),
    file("ui/app.css", ".x{width:480px}", "/"),
  ];
  const plan = planRouteInvolvement(files);
  assert.deepEqual(plan.get("/"), ["ui/index.html", "ui/app.css"]);
});

test("un proyecto TSX sigue resolviendo sus imports como antes", () => {
  const files = [
    file("src/app/page.tsx", `import { CouponBox } from "../components/CouponBox";`, "/", true),
    file("src/components/CouponBox.tsx", "export function CouponBox() { return null; }", "/"),
  ];
  const involved = collectImportedFiles("src/app/page.tsx", files);
  assert.deepEqual(involved, ["src/components/CouponBox.tsx"]);
});
