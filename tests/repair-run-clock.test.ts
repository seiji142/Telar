import { test } from "node:test";
import assert from "node:assert/strict";

import {
  REPAIR_DEADLINE_MS,
  abortMessage,
  formatElapsed,
  shouldGiveUp,
} from "../src/lib/repair-run-clock.ts";

test("el reloj muestra mm:ss desde el arranque", () => {
  assert.equal(formatElapsed(0), "00:00");
  assert.equal(formatElapsed(999), "00:00");
  assert.equal(formatElapsed(42_000), "00:42");
  assert.equal(formatElapsed(65_000), "01:05");
  assert.equal(formatElapsed(REPAIR_DEADLINE_MS), "10:00");
});

test("un reloj negativo no muestra números raros", () => {
  assert.equal(formatElapsed(-5_000), "00:00");
});

test("el deadline vence recién al llegar, no antes", () => {
  assert.equal(shouldGiveUp(REPAIR_DEADLINE_MS - 1), false);
  assert.equal(shouldGiveUp(REPAIR_DEADLINE_MS), true);
  assert.equal(shouldGiveUp(REPAIR_DEADLINE_MS + 1), true);
});

test("cortar por tiempo dice a qué hora cortó y avisa que la corrida sigue", () => {
  const message = abortMessage("timeout", 300_000);
  assert.match(message, /05:00/);
  assert.match(message, /puede seguir en el servidor/);
});

test("cancelar a mano también lo dice, sin culpar al servidor", () => {
  const message = abortMessage("manual", 35_000);
  assert.match(message, /00:35/);
  assert.match(message, /Cancelaste/);
  assert.match(message, /puede seguir en el servidor/);
});
