import { test } from "node:test";
import assert from "node:assert/strict";

import {
  clearStaticA11yCache,
  lintJsxFile,
  lintProjectFiles,
} from "../src/lib/jsx-a11y-lint.ts";

const bad = `export function Card() {
  return (
    <div>
      <img src="/logo.png" />
      <a href="#">inicio</a>
    </div>
  );
}
`;

const clean = `export function Card() {
  return (
    <div>
      <img src="/logo.png" alt="Logo" />
      <a href="/inicio">inicio</a>
    </div>
  );
}
`;

test("una imagen sin alt es un hallazgo estático con su línea", () => {
  const findings = lintJsxFile("src/components/Card.tsx", bad);
  const alt = findings.find((finding) => finding.ruleId === "jsx-a11y/alt-text");

  assert.ok(alt, "debe reportar alt-text");
  assert.equal(alt.line, 4);
  assert.equal(alt.filePath, "src/components/Card.tsx");
  assert.match(alt.message, /alt/i);
});

test("un componente limpio no reporta nada", () => {
  assert.deepEqual(lintJsxFile("src/components/Card.tsx", clean), []);
});

test("un archivo que no es JSX no se lintea", () => {
  assert.deepEqual(lintJsxFile("src/app/globals.css", "body { color: red; }"), []);
});

test("solo los archivos del flujo entran y el tope se respeta", () => {
  clearStaticA11yCache();
  const files = [
    { filePath: "src/components/Card.tsx", content: bad },
    { filePath: "src/components/Otra.tsx", content: bad },
    { filePath: "src/components/story.jsx", content: bad },
  ];

  const onlyCard = lintProjectFiles(files, ["src/components/Card.tsx"]);
  assert.equal(onlyCard.length > 0, true);
  assert.ok(onlyCard.every((finding) => finding.filePath === "src/components/Card.tsx"));

  const capped = lintProjectFiles(files, undefined, 1);
  assert.equal(new Set(capped.map((finding) => finding.filePath)).size, 1);
});

test("el resultado sale ordenado y cacheado por contenido", () => {
  clearStaticA11yCache();
  const files = [
    { filePath: "b/Card.tsx", content: bad },
    { filePath: "a/Card.tsx", content: bad },
  ];
  const first = lintProjectFiles(files);
  const second = lintProjectFiles([...files].reverse());
  assert.deepEqual(first, second);
  assert.equal(first[0].filePath.startsWith("a/"), true);
});
