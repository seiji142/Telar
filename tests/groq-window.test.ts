import { test } from "node:test";
import assert from "node:assert/strict";

import {
  chooseAccount,
  chargedTokens,
  dailyQuotaFromHeaders,
  executeGroqRequest,
  groqRetryDelayMs,
  GROQ_TPM_LIMIT,
  GROQ_WINDOW_MS,
  organizationFromError,
  quotaAvailable,
  recordUsage,
  repairRunTokenBudget,
  spentInWindow,
  waitForAccount,
  type GroqAccount,
} from "../src/lib/groq-window.ts";

const T0 = 1_000_000;

function account(key: string, usage: Array<[number, number]> = []): GroqAccount {
  return { key, entries: usage.map(([at, tokens]) => ({ at, tokens })) };
}

test("una cuenta vacía toma el turno sin esperar", () => {
  const plan = chooseAccount([account("a")], 5600, T0);
  assert.equal(plan.accountIndex, 0);
  assert.equal(plan.waitMs, 0);
});

test("el turno 4 cae en la segunda cuenta y no espera", () => {
  const a = account("a", [
    [T0, 1000],
    [T0 + 5000, 2000],
    [T0 + 10000, 3200],
  ]);
  const b = account("b");
  const plan = chooseAccount([a, b], 5600, T0 + 15000);
  assert.equal(plan.accountIndex, 1, "debería elegir la cuenta libre");
  assert.equal(plan.waitMs, 0);
});

test("con las dos cuentas llenas devuelve la espera menor", () => {
  const a = account("a", [
    [T0, 4000],
    [T0 + 2000, 4000],
  ]);
  const b = account("b", [
    [T0 + 10000, 4000],
    [T0 + 12000, 4000],
  ]);
  const plan = chooseAccount([a, b], 4000, T0 + 20000);
  assert.equal(plan.accountIndex, 0, "la primera libera antes");
  assert.ok(plan.waitMs > 0, `espera esperada > 0, fue ${plan.waitMs}`);
});

test("un costo mayor al límite por minuto es imposible, no esperable", () => {
  assert.equal(waitForAccount([], 9000, T0), -1);
  assert.deepEqual(chooseAccount([account("a")], 9000, T0), { accountIndex: null, waitMs: -1 });
});

test("lo que ya salió de la ventana no cuenta", () => {
  const entries = [{ at: T0 - 61_000, tokens: 8000 }];
  assert.equal(spentInWindow(entries, T0), 0);
  assert.equal(waitForAccount(entries, 5600, T0), 0);
});

test("la espera es hasta que expira lo justo y necesario", () => {
  const entries = [
    { at: T0, tokens: 5000 },
    { at: T0 + 30_000, tokens: 3000 },
  ];
  // Necesita 4000: con 5000 fuera de la ventana alcanza, o sea a los 60s del primero.
  assert.equal(waitForAccount(entries, 4000, T0 + 40_000), 20_000);
});

test("registrar uso acumula y descarta lo viejo", () => {
  const a = account("a");
  recordUsage(a, 1000, T0);
  recordUsage(a, 2000, T0 + 1000);
  assert.equal(spentInWindow(a.entries, T0 + 2000), 3000);
  recordUsage(a, 500, T0 + 70_000);
  assert.equal(spentInWindow(a.entries, T0 + 70_000), 500);
});

test("se detecta la organización del cuerpo de error", () => {
  const body = '{"error":{"message":"Rate limit reached ... in organization `org_01knwtngbaexgs3km5eskg9ybz`"}}';
  assert.equal(organizationFromError(body), "org_01knwtngbaexgs3km5eskg9ybz");
});

test("un cuerpo sin organización devuelve null", () => {
  assert.equal(organizationFromError('{"error":{"message":"boom"}}'), null);
});

test("retry-after y el reset de tokens se convierten a milisegundos", () => {
  assert.equal(groqRetryDelayMs(new Headers({ "retry-after": "2" })), 2000);
  assert.equal(groqRetryDelayMs(new Headers({ "x-ratelimit-reset-tokens": "7.66s" })), 7660);
  assert.equal(groqRetryDelayMs(new Headers({ "x-ratelimit-reset-tokens": "1m2.5s" })), 62_500);
  assert.equal(groqRetryDelayMs(new Headers()), null);
});

test("una cuenta bloqueada por un 429 espera su reinicio", () => {
  const blocked = account("a");
  blocked.blockedUntil = T0 + 5000;
  const other = account("b");
  assert.deepEqual(chooseAccount([blocked], 1000, T0), { accountIndex: 0, waitMs: 5000 });
  assert.deepEqual(chooseAccount([blocked, other], 1000, T0), { accountIndex: 1, waitMs: 0 });
});

test("un 429 espera retry-after y reintenta en vez de abortar", async () => {
  let now = T0;
  let calls = 0;
  const sleeps: number[] = [];
  const result = await executeGroqRequest({
    accounts: [account("a")],
    initialAccountIndex: 0,
    estimatedCost: 1000,
    request: async () => {
      calls += 1;
      if (calls === 1) {
        return new Response('{"error":{"message":"Rate limit reached for tokens per minute"}}', {
          status: 429,
          headers: { "retry-after": "2" },
        });
      }
      return new Response('{"usage":{"prompt_tokens":100,"completion_tokens":20}}', { status: 200 });
    },
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms);
      now += ms;
    },
  });

  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [2000]);
  assert.equal(result.waitedMs, 2000);
  assert.equal(result.accountIndex, 0);
  assert.equal(result.response?.status, 200);
  assert.equal(result.error, undefined);
});

test("un 429 sale por la segunda cuenta si está libre", async () => {
  const keys: string[] = [];
  const sleeps: number[] = [];
  const result = await executeGroqRequest({
    accounts: [account("a"), account("b")],
    initialAccountIndex: 0,
    estimatedCost: 1000,
    request: async (key) => {
      keys.push(key);
      if (key === "a") {
        return new Response('{"error":{"message":"TPM limit"}}', {
          status: 429,
          headers: { "retry-after": "30" },
        });
      }
      return new Response("{}", { status: 200 });
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });

  assert.deepEqual(keys, ["a", "b"]);
  assert.deepEqual(sleeps, []);
  assert.equal(result.accountIndex, 1);
  assert.equal(result.response?.status, 200);
});

test("un 429 no espera más que el presupuesto restante", async () => {
  let calls = 0;
  const sleeps: number[] = [];
  const result = await executeGroqRequest({
    accounts: [account("a")],
    initialAccountIndex: 0,
    estimatedCost: 1000,
    maxWaitMs: 1000,
    request: async () => {
      calls += 1;
      return new Response('{"error":{"message":"TPM limit"}}', {
        status: 429,
        headers: { "x-ratelimit-reset-tokens": "7.66s" },
      });
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });

  assert.equal(calls, 1);
  assert.deepEqual(sleeps, []);
  assert.equal(result.response, undefined);
  assert.equal(result.error?.status, 429);
  assert.match(result.error?.body ?? "", /TPM limit/);
});

test("un error que no es 429 no se reintenta", async () => {
  let calls = 0;
  const result = await executeGroqRequest({
    accounts: [account("a")],
    initialAccountIndex: 0,
    estimatedCost: 1000,
    request: async () => {
      calls += 1;
      return new Response('{"error":{"message":"bad request"}}', { status: 400 });
    },
  });

  assert.equal(calls, 1);
  assert.equal(result.error?.status, 400);
});

test("dos modelos de una organización no se descuentan entre sí", () => {
  const entries = [
    { at: T0, tokens: 8000, model: "openai/gpt-oss-120b" },
    { at: T0 + 1000, tokens: 0, model: "openai/gpt-oss-20b" },
  ];

  assert.equal(spentInWindow(entries, T0 + 2000, GROQ_WINDOW_MS, "openai/gpt-oss-120b"), 8000);
  assert.equal(spentInWindow(entries, T0 + 2000, GROQ_WINDOW_MS, "openai/gpt-oss-20b"), 0);
  assert.equal(waitForAccount(entries, 5600, T0 + 2000, GROQ_TPM_LIMIT, "openai/gpt-oss-20b"), 0);
});

test("los tokens cacheados no cuentan contra la ventana", () => {
  const entries = [{ at: T0, tokens: 6000, cached: 5800 }];

  assert.equal(chargedTokens(entries[0]), 200);
  assert.equal(spentInWindow(entries, T0 + 1000), 200);
  assert.equal(waitForAccount(entries, 5600, T0 + 1000), 0);
});

test("el ledger guarda el modelo de cada turno y lo que salió de caché", () => {
  const a = account("a");
  recordUsage(a, 6000, T0, { model: "openai/gpt-oss-20b", cached: 5000 });

  assert.deepEqual(a.entries, [{ at: T0, tokens: 6000, model: "openai/gpt-oss-20b", cached: 5000 }]);
  assert.equal(spentInWindow(a.entries, T0, GROQ_WINDOW_MS), 1000);
});

test("una organización sin requests del día espera el reinicio en vez de fallar", () => {
  const spent = account("groq");
  spent.quota = { limit: 1000, remaining: 0, resetAt: T0 + 30_000 };
  const free = account("gemini");

  assert.equal(quotaAvailable(spent, T0), false);
  assert.deepEqual(chooseAccount([spent], 1000, T0), { accountIndex: 0, waitMs: 30_000 });
  assert.deepEqual(chooseAccount([spent, free], 1000, T0), { accountIndex: 1, waitMs: 0 });
  assert.equal(quotaAvailable(spent, T0 + 30_000), true);
});

test("la cuota diaria se lee de los headers del proveedor", () => {
  const headers = new Headers({
    "x-ratelimit-limit-requests": "1000",
    "x-ratelimit-remaining-requests": "0",
    "x-ratelimit-reset-requests": "2m59.56s",
  });

  assert.deepEqual(dailyQuotaFromHeaders(headers, T0), { limit: 1000, remaining: 0, resetAt: T0 + 179_560 });
  assert.equal(dailyQuotaFromHeaders(new Headers(), T0), null);
});

test("el presupuesto de la corrida arranca en la ventana del proveedor y se puede acotar", () => {
  // Por defecto: una corrida que entra en un minuto no espera nunca.
  assert.equal(repairRunTokenBudget({}), GROQ_TPM_LIMIT);
  assert.equal(repairRunTokenBudget({ REPAIR_RUN_TOKEN_BUDGET: "3000" }), 3000);
  // Un valor inválido no puede dejar el presupuesto en cero ni en NaN.
  assert.equal(repairRunTokenBudget({ REPAIR_RUN_TOKEN_BUDGET: "no-es-un-numero" }), GROQ_TPM_LIMIT);
  assert.equal(repairRunTokenBudget({ REPAIR_RUN_TOKEN_BUDGET: "-5" }), GROQ_TPM_LIMIT);
});

test("un turno exitoso actualiza la cuota del día de esa organización", async () => {
  const a = account("a");
  const result = await executeGroqRequest({
    accounts: [a],
    initialAccountIndex: 0,
    estimatedCost: 1000,
    request: async () =>
      new Response("{}", {
        status: 200,
        headers: {
          "x-ratelimit-limit-requests": "20",
          "x-ratelimit-remaining-requests": "19",
        },
      }),
  });

  assert.equal(result.response?.status, 200);
  assert.equal(a.quota?.limit, 20);
  assert.equal(a.quota?.remaining, 19);
});
