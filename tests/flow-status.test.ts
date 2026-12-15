import { test } from "node:test";
import assert from "node:assert/strict";

import { declaredCounters, deriveFlowStatus, isDevServerNoise, isLikelyBlank, isSameOriginRequest, isSameRoute } from "../src/lib/flow-status.ts";

const clean = {
  stepFailed: false,
  sameOriginFailures: [],
  uncaughtErrors: [],
  consoleErrorCount: 0,
  overflowPx: 0,
  seriousAxeCount: 0,
  contrastOnly: false,
  tapTargetViolations: 0,
  blankPage: false,
};

test("el mismo camino con query distinta es otra ruta", () => {
  assert.equal(isSameRoute("http://x/a?p=1", "http://x/a?p=1"), true);
  assert.equal(isSameRoute("http://x/a?p=1", "http://x/a?p=2"), false);
  assert.equal(isSameRoute("http://x/a", "http://x/b"), false);
  assert.equal(isSameRoute("http://x/a", "http://y/a"), false);
  // An unreadable URL is not a route we can call the same.
  assert.equal(isSameRoute("no-url", "http://x/a"), false);
});

test("un flujo sin señales queda OK", () => {  const result = deriveFlowStatus(clean);
  assert.equal(result.status, "OK");
  assert.equal(result.errorType, "none");
});

test("un 403 mismo origen no puede pasar por OK", () => {
  const result = deriveFlowStatus({
    ...clean,
    sameOriginFailures: [{ method: "GET", url: "/api/info", status: 403, durationMs: 12 }],
  });
  assert.equal(result.status, "FALLIDO");
  assert.equal(result.errorType, "network_validation");
});

test("una excepción no capturada del navegador es FALLIDO", () => {
  const result = deriveFlowStatus({
    ...clean,
    uncaughtErrors: ["TypeError: Cannot read properties of undefined"],
  });
  assert.equal(result.status, "FALLIDO");
  assert.equal(result.errorType, "runtime_js");
});

test("un console.error aislado no convierte el flujo en FALLIDO", () => {
  const result = deriveFlowStatus({ ...clean, consoleErrorCount: 2 });
  assert.equal(result.status, "ADVERTENCIA");
  assert.equal(result.errorType, "none");
});

test("un paso fallido sigue siendo FALLIDO y gana sobre las métricas visuales", () => {
  const result = deriveFlowStatus({
    ...clean,
    stepFailed: true,
    overflowPx: 120,
    seriousAxeCount: 3,
  });
  assert.equal(result.status, "FALLIDO");
  assert.equal(result.errorType, "logic_calculation");
});

test("un paso fallido con error de red se clasifica como network_validation", () => {
  const result = deriveFlowStatus({
    ...clean,
    stepFailed: true,
    sameOriginFailures: [{ method: "POST", url: "/api/run", status: 500, durationMs: 12 }],
  });
  assert.equal(result.status, "FALLIDO");
  assert.equal(result.errorType, "network_validation");
});

test("overflow horizontal es ADVERTENCIA con visual_layout", () => {
  const result = deriveFlowStatus({ ...clean, overflowPx: 105 });
  assert.equal(result.status, "ADVERTENCIA");
  assert.equal(result.errorType, "visual_layout");
});

test("axe serious solo de contraste se clasifica como visual_contrast", () => {
  const result = deriveFlowStatus({
    ...clean,
    seriousAxeCount: 1,
    contrastOnly: true,
  });
  assert.equal(result.status, "ADVERTENCIA");
  assert.equal(result.errorType, "visual_contrast");
});

test("axe serious de otra regla es ADVERTENCIA sin tipo visual", () => {
  const result = deriveFlowStatus({ ...clean, seriousAxeCount: 2, contrastOnly: false });
  assert.equal(result.status, "ADVERTENCIA");
  assert.equal(result.errorType, "none");
});

test("tap targets chicos son ADVERTENCIA", () => {
  const result = deriveFlowStatus({ ...clean, tapTargetViolations: 4 });
  assert.equal(result.status, "ADVERTENCIA");
});

test("una imagen rota es ADVERTENCIA y no se confunde con un flujo limpio", () => {
  assert.equal(deriveFlowStatus(clean).status, "OK");
  assert.equal(deriveFlowStatus({ ...clean, brokenImages: 1 }).status, "ADVERTENCIA");
  assert.equal(deriveFlowStatus({ ...clean, brokenImages: 0 }).status, "OK");
});

test("una respuesta 200 no cuenta como falla", () => {
  const result = deriveFlowStatus({
    ...clean,
    sameOriginFailures: [{ method: "GET", url: "/", status: 200, durationMs: 12 }],
  });
  assert.equal(result.status, "OK");
});

test("isSameOriginRequest reconoce el mismo origen", () => {
  assert.equal(isSameOriginRequest("http://127.0.0.1:8790/?t=abc", "http://127.0.0.1:8790/api/info"), true);
});

test("isSameOriginRequest ignora terceros", () => {
  assert.equal(isSameOriginRequest("http://127.0.0.1:8790", "https://cdn.example.com/analytics.js"), false);
});

test("una página que se blanquea a sí misma no pasa por OK", () => {
  const result = deriveFlowStatus({ ...clean, blankPage: true });
  assert.equal(result.status, "FALLIDO");
  assert.equal(result.errorType, "render_failure");
});

test("un cuerpo sin texto visible cuenta como página en blanco", () => {
  assert.equal(isLikelyBlank({ elementCount: 0, visibleTextLength: 0 }), true);
  assert.equal(isLikelyBlank({ elementCount: 4, visibleTextLength: 0 }), true);
});

test("una página escasa con contenido visible no es una página en blanco", () => {
  assert.equal(isLikelyBlank({ elementCount: 0, visibleTextLength: 68 }), false);
  assert.equal(isLikelyBlank({ elementCount: 4, visibleTextLength: 120 }), false);
});

test("una pantalla real no cuenta como página en blanco", () => {
  assert.equal(isLikelyBlank({ elementCount: 18, visibleTextLength: 40 }), false);
});

test("los contadores declarados son el total menos lo que hizo el descubrimiento", () => {
  // An order-independent difference: a declared step after the discover marker
  // counts, where the old prefix snapshot ignored it.
  assert.deepEqual(
    declaredCounters({ failures: 5, uncaught: 2, console: 3 }, { failures: 4, uncaught: 1, console: 1 }),
    { failures: 1, uncaught: 1, console: 2 }
  );
  assert.deepEqual(
    declaredCounters({ failures: 2, uncaught: 0, console: 0 }, { failures: 0, uncaught: 0, console: 0 }),
    { failures: 2, uncaught: 0, console: 0 }
  );
  // The listeners cap their lists: the difference never goes negative.
  assert.deepEqual(
    declaredCounters({ failures: 0, uncaught: 0, console: 0 }, { failures: 3, uncaught: 1, console: 1 }),
    { failures: 0, uncaught: 0, console: 0 }
  );
});

test("el socket de HMR del servidor de desarrollo es ruido, no un defecto", () => {
  const noise = [
    "WebSocket connection to 'ws://127.0.0.1:3301/_next/hmr?id=abc' failed: Error during WebSocket handshake",
    "WebSocket connection to 'ws://127.0.0.1:3110/__nextjs_original-stack-frame' failed",
  ];
  for (const message of noise) assert.equal(isDevServerNoise(message), true, message);
});

test("un error real de la app no se confunde con ruido del servidor", () => {
  const real = [
    "TypeError: Cannot read properties of null (reading 'value')",
    "Failed to load resource: the server responded with a status of 500",
    "WebSocket connection to 'ws://127.0.0.1:3301/socket' failed",
    "Uncaught Error: boom",
  ];
  for (const message of real) assert.equal(isDevServerNoise(message), false, message);
});