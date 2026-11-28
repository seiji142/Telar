import { test } from "node:test";
import assert from "node:assert/strict";

import {
  describeGroqError,
  estimateMessageTokens,
  pruneToolOutputs,
} from "../src/lib/groq-limits.ts";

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
  assert.equal(estimateMessageTokens([{ role: "user", content: "1234567890" }]), Math.ceil(10 / 3.7));
});

test("una conversación que ya entra no se toca", () => {
  const messages = conversation(1);
  const result = pruneToolOutputs(messages, 5000);
  assert.equal(result.prunedCount, 0);
  assert.equal(result.messages, messages);
});

test("poda los resultados de tools más viejos hasta entrar en el presupuesto", () => {
  const messages = conversation(3);
  const result = pruneToolOutputs(messages, 4000);
  assert.ok(result.prunedCount >= 1, "debería haber podado al menos uno");
  assert.ok(estimateMessageTokens(result.messages) <= 4000);
});

test("el mensaje más nuevo de la tool sobrevive a la poda", () => {
  const messages = conversation(3);
  const result = pruneToolOutputs(messages, 4000);
  const tools = result.messages.filter((m) => m.role === "tool");
  assert.equal(tools[tools.length - 1].content, bigContent);
});

test("el system prompt y el diagnóstico nunca se podan", () => {
  const messages = conversation(3);
  const result = pruneToolOutputs(messages, 100);
  assert.equal(result.messages[0].content, "sistema");
  assert.equal(result.messages[1].content, "diagnostico");
});

test("podar dos veces no rompe ni cuenta de nuevo", () => {
  const messages = conversation(3);
  const once = pruneToolOutputs(messages, 4000);
  const twice = pruneToolOutputs(once.messages, 4000);
  assert.equal(twice.prunedCount, 0);
});

test("describe el error sin volcar el cuerpo entero", () => {
  const described = describeGroqError(429, '{"error":{"message":"Rate limit reached for tokens per minute"}}');
  assert.match(described, /Groq HTTP 429/);
  assert.match(described, /tokens per minute/);
  assert.ok(described.length < 300);
});
