import { test } from "node:test";
import assert from "node:assert/strict";

import {
  cachedSelectorIndex,
  clearSelectorIndexCache,
  contentHash,
  extractStableSelectors,
  getHeuristicFill,
  scanTags,
} from "../src/lib/selector-index.ts";

const TAGS = new Set(["input", "button", "form", "select", "textarea", "a", "div", "span", "section"]);

test("un atributo después de una arrow function no se pierde", () => {
  // El regex viejo cortaba en el `>` de `=>`: el selector y su línea
  // desaparecían del índice.
  const source = 'export function Buy() {\n  return (\n    <button onClick={() => setOpen(true)} data-testid="buy">Comprar</button>\n  );\n}\n';
  const selectors = extractStableSelectors(source, "/");

  assert.equal(selectors.length, 1);
  assert.equal(selectors[0].selector, '[data-testid="buy"]');
  assert.equal(selectors[0].strategy, "data-testid");
  assert.equal(selectors[0].line, 3);
});

test("un `>` dentro de un atributo entre comillas no corta la etiqueta", () => {
  const source = '<input placeholder="a > b" id="q" type="search" />';
  const [selector] = extractStableSelectors(source, "/buscar");

  assert.equal(selector.selector, "#q");
  assert.equal(selector.strategy, "id");
  assert.equal(selector.fieldType, "search");
});

test("una etiqueta multilínea reporta la línea donde abre", () => {
  const source = [
    "<main>",
    "  <form",
    '    id="checkout"',
    "    onSubmit={(e) => e.preventDefault()}",
    "  >",
    '    <input name="zip" placeholder="Código postal" />',
    "  </form>",
    "</main>",
  ].join("\n");
  const selectors = extractStableSelectors(source, "/checkout");

  assert.deepEqual(
    selectors.map((selector) => `${selector.selector}@${selector.line}`),
    ['#checkout@2', 'input[name="zip"]@6']
  );
});

test("un tag dentro de un comentario HTML no es un elemento", () => {
  const source = ['<!-- <button data-testid="fake"> -->', '<button data-testid="real">ok</button>'].join("\n");
  const selectors = extractStableSelectors(source, "/");

  assert.deepEqual(
    selectors.map((selector) => selector.selector),
    ['[data-testid="real"]']
  );
  assert.equal(selectors[0].line, 2);
});

test("article no se confunde con la etiqueta a", () => {
  const source = '<article name="x"><a name="go">ir</a></article>';
  const tags = scanTags(source, TAGS);
  assert.deepEqual(
    tags.map((tag) => tag.element),
    ["a"]
  );
});

test("el prefijo dinámico de un template literal sigue siendo un selector estable", () => {
  const source = "<div data-testid={`row-${item.id}`}>x</div>";
  const [selector] = extractStableSelectors(source, "/");
  assert.equal(selector.selector, '[data-testid^="row-"]');
  assert.equal(selector.strategy, "css");
});

test("el caché construye una sola vez por contenido y ruta", () => {
  clearSelectorIndexCache();
  let builds = 0;
  const build = () => {
    builds += 1;
    return ["a"];
  };

  cachedSelectorIndex("contenido", "/", build);
  cachedSelectorIndex("contenido", "/", build);
  assert.equal(builds, 1);

  cachedSelectorIndex("contenido", "/otra", build);
  assert.equal(builds, 2, "otra ruta se indexa aparte");

  cachedSelectorIndex("contenido cambiado", "/", build);
  assert.equal(builds, 3, "contenido distinto invalida el caché");
});

test("el índice devuelve copias para que el llamador no ensucie el caché", () => {
  const source = '<button data-testid="a">x</button>';
  const first = extractStableSelectors(source, "/");
  first[0].label = "mutado";
  const second = extractStableSelectors(source, "/");
  assert.equal(second[0].label, "a");
});

test("el hash es SHA-256 estable", () => {
  const hash = contentHash("hola");
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(hash, contentHash("hola"));
  assert.notEqual(hash, contentHash("hola!"));
});

test("el heurístico de relleno sigue disponible desde el índice", () => {
  assert.equal(getHeuristicFill("email", "correo").rule, "heuristica:email-rfc5322");
});
