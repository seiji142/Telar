import { test } from "node:test";
import assert from "node:assert/strict";

import { normalizeUrlBaseUrl, parseExternalUrls } from "../src/lib/url-project.ts";

test("parseExternalUrls normaliza la lista y deriva el origen de la primera URL", () => {
  const parsed = parseExternalUrls([
    " https://one.example/app?t=1 ",
    "http://two.example:4000/cart",
  ]);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.baseUrl, "https://one.example");
  assert.deepEqual(parsed.targets, [
    { url: "https://one.example/app?t=1", origin: "https://one.example", route: "/app" },
    { url: "http://two.example:4000/cart", origin: "http://two.example:4000", route: "/cart" },
  ]);
});

test("parseExternalUrls rechaza listas vacías y URLs sin http(s)", () => {
  const empty = parseExternalUrls(["  "]);
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.match(empty.error, /al menos una URL/);

  const invalid = parseExternalUrls(["ftp://example.com"]);
  assert.equal(invalid.ok, false);
  if (!invalid.ok) assert.match(invalid.error, /http:\/\/ o https:\/\//);
});

test("normalizeUrlBaseUrl valida y reduce al origen", () => {
  assert.equal(normalizeUrlBaseUrl("https://one.example/path?t=1"), "https://one.example");
  assert.equal(normalizeUrlBaseUrl("no-es-url"), null);
});
