import { test } from "node:test";
import assert from "node:assert/strict";

import { CHARS_PER_TOKEN, estimateTokens } from "../src/lib/token-estimate.ts";

test("el divisor está calibrado contra el uso real (3,4 y no 3,7)", () => {
  // Medido 2026-12-15 con usage.prompt_tokens de gpt-oss-20b: el request real
  // del reparador (system prompt + payload JSON con fragmento de código) dio
  // 3,46 chars/token. 3,4 deja un margen chico hacia sobreestimar.
  assert.equal(CHARS_PER_TOKEN, 3.4);
});

test("estima tokens por caracteres y nunca devuelve cero para texto", () => {
  assert.equal(estimateTokens(""), 0);
  assert.equal(estimateTokens("a"), 1);
  assert.equal(estimateTokens("1234567890"), Math.ceil(10 / 3.4));
});

test("el request real medido queda del lado seguro", () => {
  // 3.598 caracteres medidos como 1.040 tokens reales: el estimador no debe
  // quedar por debajo (un guard que subcuenta deja pasar un request que no entra).
  assert.ok(estimateTokens("x".repeat(3598)) >= 1040);
});
