import { test } from "node:test";
import assert from "node:assert/strict";

import {
  describeGroqError,
  estimateMessageTokens,
  fitHistoryToBudget,
} from "../src/lib/groq-limits.ts";
import { CHARS_PER_TOKEN } from "../src/lib/token-estimate.ts";

const bigContent = "x".repeat(10_000); // ~2.700 tokens

function conversation(toolResults: number) {
  const messages: Array<{ role: string; content: string | null }> = [
    { role: "system", content: "sistema" },
    { role: "user", content: "diagnostico" },
  ];
  for (let i = 0; i < toolResults; i += 1) {
    messages.push({ role: "assistant", content: null });
    messages.push({ role: "tool", content: bigContent });
  }
  return messages;
}

test("estima tokens por caracteres", () => {
  assert.equal(estimateMessageTokens([{ role: "user", content: "1234567890" }]), Math.ceil(10 / CHARS_PER_TOKEN));
});

test("una conversación que ya entra no se toca", () => {
  const messages = conversation(1);
  const result = fitHistoryToBudget(messages, 5000);
  assert.equal(result.shrunk, 0);
  assert.equal(result.exceeded, false);
  assert.equal(result.messages, messages);
});

test("recorta los resultados más nuevos y deja el prefijo byte a byte", () => {
  const messages = conversation(3);
  const result = fitHistoryToBudget(messages, 4000);

  assert.ok(result.shrunk >= 1, "debería haber recortado al menos uno");
  assert.ok(estimateMessageTokens(result.messages) <= 4000);
  // El prefijo es lo que el proveedor cachea: el primer tool output no se toca.
  const tools = result.messages.filter((m) => m.role === "tool");
  assert.equal(tools[0].content, bigContent);
  assert.notEqual(tools[tools.length - 1].content, bigContent);
});

test("el system prompt y el diagnóstico nunca se recortan", () => {
  const messages = conversation(3);
  const result = fitHistoryToBudget(messages, 100);
  assert.equal(result.messages[0].content, "sistema");
  assert.equal(result.messages[1].content, "diagnostico");
});

test("si no entra ni vaciando las tools lo dice en vez de mentir", () => {
  const messages = conversation(1);
  const result = fitHistoryToBudget(messages, 1);
  assert.equal(result.exceeded, true);
});

test("recortar dos veces no vuelve a contar", () => {
  const messages = conversation(3);
  const once = fitHistoryToBudget(messages, 4000);
  const twice = fitHistoryToBudget(once.messages, 4000);
  assert.equal(twice.shrunk, 0);
});

test("describe el error sin volcar el cuerpo entero", () => {
  const described = describeGroqError(429, '{"error":{"message":"Rate limit reached for tokens per minute"}}');
  assert.match(described, /Groq HTTP 429/);
  assert.match(described, /tokens per minute/);
  assert.ok(described.length < 300);
});
