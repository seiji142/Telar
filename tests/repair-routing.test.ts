import { test } from "node:test";
import assert from "node:assert/strict";

import {
  classifyBatch,
  classifyTarget,
  escalate,
  externalProviderEnabled,
  externalProviderForProject,
  isModelOutputRejection,
  routeChain,
  type ModelRoute,
} from "../src/lib/repair-routing.ts";

const SMALL: ModelRoute = { provider: "groq", model: "openai/gpt-oss-20b" };
const LARGE: ModelRoute = { provider: "groq", model: "openai/gpt-oss-120b" };

test("un tap target es geometría aunque viva en un componente", () => {
  assert.equal(classifyTarget({ kind: "tap-target", filePath: "src/components/Button.tsx" }), "geometry");
});

test("hover y scroll son geometría", () => {
  assert.equal(classifyTarget({ kind: "hover", filePath: "src/app/page.tsx" }), "geometry");
  assert.equal(classifyTarget({ kind: "scroll" }), "geometry");
});

test("click, tab, focus, text, paso, axe y consola son lógica", () => {
  assert.equal(classifyTarget({ kind: "click" }), "logic");
  assert.equal(classifyTarget({ kind: "tab" }), "logic");
  assert.equal(classifyTarget({ kind: "focus" }), "logic");
  assert.equal(classifyTarget({ kind: "text" }), "logic");
  assert.equal(classifyTarget({ kind: "step", filePath: "src/app/globals.css" }), "logic");
  // Una violación axe se cierra en el markup del elemento, no en una regla.
  assert.equal(classifyTarget({ kind: "a11y", filePath: "src/app/globals.css" }), "logic");
  // Un error de consola es la causa en JS/TS, no una regla de estilo.
  assert.equal(classifyTarget({ kind: "console", filePath: "src/app/globals.css" }), "logic");
});

test("sin origen manda la extensión del archivo", () => {
  assert.equal(classifyTarget({ filePath: "src/app/styles/Card.SCSS" }), "geometry");
  assert.equal(classifyTarget({ filePath: "src/app/page.tsx" }), "logic");
  assert.equal(classifyTarget({}), "logic");
});

test("un lote con un solo blanco de lógica se resuelve con el modelo grande", () => {
  const targets = [
    { kind: "tap-target" as const },
    { kind: "hover" as const },
    { kind: "click" as const },
  ];
  assert.equal(classifyBatch(targets), "logic");
  assert.equal(classifyBatch([{ kind: "tap-target" as const }, { kind: "scroll" as const }]), "geometry");
});

test("la cadena arranca barata y escala al modelo grande", () => {
  assert.deepEqual(routeChain("geometry"), [SMALL, LARGE]);
  assert.deepEqual(routeChain("logic"), [LARGE, SMALL]);
});

test("un modelo fijado por el operador desactiva la clasificación", () => {
  const pinned: ModelRoute = { provider: "groq", model: "qwen/qwen3.8-27b" };
  assert.deepEqual(routeChain("geometry", { pinned }), [pinned]);
  assert.deepEqual(routeChain("logic", { pinned }), [pinned]);
});

test("el proveedor externo solo entra si el proyecto lo habilita", () => {
  const withoutGemini = routeChain("geometry");
  assert.equal(withoutGemini.some((route) => route.provider === "gemini"), false);

  const withGemini = routeChain("geometry", { geminiEnabled: true });
  assert.equal(withGemini.at(-1)?.provider, "gemini");
  assert.equal(withoutGemini.length + 1, withGemini.length);
});

test("escalar avanza al siguiente de la cadena y se detiene al final", () => {
  const chain = routeChain("geometry");
  assert.deepEqual(escalate(chain, undefined), SMALL);
  assert.deepEqual(escalate(chain, SMALL), LARGE);
  assert.equal(escalate(chain, LARGE), undefined);
});

test("escalar un modelo que no está en la cadena vuelve al primero", () => {
  const chain = routeChain("geometry");
  assert.deepEqual(escalate(chain, { provider: "groq", model: "otro/modelo" }), SMALL);
});

test("el proveedor que rechaza la salida del modelo es falla del modelo, no fin de la corrida", () => {
  // Medido en el entorno de test: gpt-oss-20b devolvió argumentos de tool call
  // que no son JSON y Groq respondió 400. Corresponde escalar, no abortar.
  assert.equal(isModelOutputRejection(400, '{"error":{"message":"Failed to parse tool call arguments as JSON"}}'), true);
  assert.equal(isModelOutputRejection(400, '{"error":{"message":"Invalid API key"}}'), false);
  assert.equal(isModelOutputRejection(429, '{"error":{"message":"tool call rate limit"}}'), false);
  assert.equal(isModelOutputRejection(500, "Failed to parse tool call arguments"), false);
});

test("el interruptor por proyecto no alcanza sin el opt-in de la máquina", () => {
  const env = { GEMINI_API_KEY: "clave", REPAIR_ALLOW_EXTERNAL_PROVIDER: "true" };
  assert.equal(externalProviderForProject({ projectAllows: true, env }), true);
  assert.equal(externalProviderForProject({ projectAllows: false, env }), false);
  // Sin opt-in de máquina, el flag del proyecto no hace nada.
  assert.equal(
    externalProviderForProject({ projectAllows: true, env: { GEMINI_API_KEY: "clave" } }),
    false
  );
  assert.equal(externalProviderForProject({ projectAllows: true, env: {} }), false);
});

test("el código no sale de la máquina sin clave y opt-in explícito", () => {
  // Una clave sola no alcanza: el tier gratuito entrena con el contenido que
  // recibe, así que la decisión tiene que ser deliberada y por duplicado.
  assert.equal(externalProviderEnabled({}), false);
  assert.equal(externalProviderEnabled({ GEMINI_API_KEY: "clave" }), false);
  assert.equal(externalProviderEnabled({ REPAIR_ALLOW_EXTERNAL_PROVIDER: "true" }), false);
  assert.equal(externalProviderEnabled({ GEMINI_API_KEY: "  " , REPAIR_ALLOW_EXTERNAL_PROVIDER: "true" }), false);
  assert.equal(externalProviderEnabled({ GEMINI_API_KEY: "clave", REPAIR_ALLOW_EXTERNAL_PROVIDER: "false" }), false);
  assert.equal(externalProviderEnabled({ GEMINI_API_KEY: "clave", REPAIR_ALLOW_EXTERNAL_PROVIDER: "true" }), true);
  assert.equal(externalProviderEnabled({ GEMINI_API_KEY: "clave", REPAIR_ALLOW_EXTERNAL_PROVIDER: "TRUE" }), true);
});
