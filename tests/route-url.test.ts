import { test } from "node:test";
import assert from "node:assert/strict";

import {
  flowGotoUrl,
  joinRouteUrl,
  resolveFlowBaseUrl,
  resolveUrlFlowTarget,
} from "../src/lib/route-url.ts";

test("una URL base con token conserva el query string en la ruta raíz", () => {
  assert.equal(
    joinRouteUrl("http://127.0.0.1:8790/?t=abc123", "/"),
    "http://127.0.0.1:8790/?t=abc123"
  );
});

test("un baseUrl sin barra final arma la ruta de un proyecto de carpeta", () => {
  assert.equal(joinRouteUrl("http://localhost:3200", "/cart"), "http://localhost:3200/cart");
});

test("un baseUrl con barra final no duplica la barra", () => {
  assert.equal(joinRouteUrl("http://localhost:3200/", "/cart"), "http://localhost:3200/cart");
});

test("un baseUrl con subruta conserva la subruta", () => {
  assert.equal(joinRouteUrl("http://host/app?x=1", "/cart"), "http://host/app/cart?x=1");
});

test("el token sobrevive al agregar una ruta hija", () => {
  assert.equal(joinRouteUrl("http://host:8790/?t=abc", "/login"), "http://host:8790/login?t=abc");
});

test("una ruta sin barra inicial se normaliza", () => {
  assert.equal(joinRouteUrl("http://host:3200", "cart"), "http://host:3200/cart");
});

test("una base que no es una URL se concatena como antes", () => {
  assert.equal(joinRouteUrl("no-es-url", "/x"), "no-es-url/x");
});

test("cada URL de un proyecto externo conserva su propio origen", () => {
  assert.deepEqual(resolveUrlFlowTarget("https://one.example/search?q=1"), {
    origin: "https://one.example",
    route: "/search",
  });
  assert.deepEqual(resolveUrlFlowTarget("http://two.example:4000/cart"), {
    origin: "http://two.example:4000",
    route: "/cart",
  });
});

test("un flujo externo verifica contra el origen de su propia URL goto", () => {
  const steps = [
    {
      action: "goto",
      value: "http://two.example:4000/cart?t=abc",
    },
  ];
  assert.equal(flowGotoUrl(steps), "http://two.example:4000/cart?t=abc");
  assert.equal(resolveFlowBaseUrl(steps, "https://one.example"), "http://two.example:4000");
});

test("un flujo de carpeta sin URL absoluta conserva el baseUrl del proyecto", () => {
  const steps = [{ action: "goto", value: "/cart" }];
  assert.equal(flowGotoUrl(steps), null);
  assert.equal(resolveFlowBaseUrl(steps, "http://localhost:3200"), "http://localhost:3200");
});
