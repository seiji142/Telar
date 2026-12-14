/**
 * Spreads a multi-turn repair across several Groq accounts so the per-minute
 * token ceiling stops being a wall.
 *
 * The ceiling is per organization: 8,000 tokens per minute. A tool-calling loop
 * needs four or five turns and therefore more than one minute's worth of tokens,
 * so a single account waits, and waiting on one account while another is idle is
 * wasted time. Turns are stateless — the whole message array is resent — so a
 * turn can go to whichever account has room right now.
 */
export const GROQ_TPM_LIMIT = 8000;
export const GROQ_WINDOW_MS = 60_000;

/**
 * Measured token ceiling for one repair run. The roadmap promised a per-flow cap
 * and the provider charges every resent turn, so the default is one minute of
 * the per-minute window: a run that fits it never has to wait for one.
 * Overridable per environment with `REPAIR_RUN_TOKEN_BUDGET`.
 */
export function repairRunTokenBudget(env: Record<string, string | undefined> = process.env): number {
  const configured = Number(env.REPAIR_RUN_TOKEN_BUDGET ?? "");
  if (Number.isFinite(configured) && configured > 0) return Math.floor(configured);
  return GROQ_TPM_LIMIT;
}

export interface LedgerEntry {
  /** Epoch milliseconds when the request finished. */
  at: number;
  tokens: number;
  /** Model that spent the tokens: Groq keeps a separate ceiling per model. */
  model?: string;
  /** Prompt tokens the provider served from its cache; they do not count. */
  cached?: number;
}

/** Requests per day left for this organization, learned from its own headers. */
export interface DailyQuota {
  limit: number;
  remaining: number;
  /** Epoch milliseconds when the daily counter resets, when advertised. */
  resetAt?: number;
}

export interface GroqAccount {
  key: string;
  entries: LedgerEntry[];
  /** A 429 told us when this organization can accept tokens again. */
  blockedUntil?: number;
  /** Groq applies limits per organization, not per API key. */
  organization?: string;
  /** Published by `x-ratelimit-*-requests`; absent when the provider omits it. */
  quota?: DailyQuota;
}

/**
 * Tokens this entry actually charges against a limit. Groq documents that
 * cached prompt tokens do not count towards rate limits, so billing the raw
 * total made turns wait for room that was already there.
 */
export function chargedTokens(entry: LedgerEntry): number {
  return Math.max(0, entry.tokens - (entry.cached ?? 0));
}

/**
 * Tokens still inside the rolling window, ignoring what already aged out.
 * With `model`, only that model's spend counts: the per-minute ceiling is per
 * model, so two models of one organization do not compete for the same room.
 * Entries without a model (older runs) stay charged to every model, which is
 * conservative on purpose.
 */
export function spentInWindow(
  entries: LedgerEntry[],
  now: number,
  windowMs = GROQ_WINDOW_MS,
  model?: string
): number {
  let spent = 0;
  for (const entry of entries) {
    if (now - entry.at >= windowMs) continue;
    if (model !== undefined && entry.model !== undefined && entry.model !== model) continue;
    spent += chargedTokens(entry);
  }
  return spent;
}

/**
 * Milliseconds to wait before `cost` fits in this account's window. Zero when it
 * fits now, and -1 when it can never fit (the cost alone exceeds the limit).
 */
export function waitForAccount(
  entries: LedgerEntry[],
  cost: number,
  now: number,
  limit = GROQ_TPM_LIMIT,
  model?: string
): number {
  if (cost > limit) return -1;
  if (spentInWindow(entries, now, GROQ_WINDOW_MS, model) + cost <= limit) return 0;

  const ordered = [...entries]
    .filter((entry) => now - entry.at < GROQ_WINDOW_MS)
    .filter((entry) => model === undefined || entry.model === undefined || entry.model === model)
    .sort((a, b) => a.at - b.at);

  let spent = spentInWindow(entries, now, GROQ_WINDOW_MS, model);
  let readyAt = now;
  for (const entry of ordered) {
    if (spent + cost <= limit) break;
    spent -= chargedTokens(entry);
    readyAt = Math.max(readyAt, entry.at + GROQ_WINDOW_MS);
  }
  return spent + cost <= limit ? readyAt - now : -1;
}

export interface TurnPlan {
  /** Index of the account to use, or null when every account must wait. */
  accountIndex: number | null;
  /** Whether the chosen account can take the turn right away. */
  waitMs: number;
}

/**
 * Whether this organization can still take a request today. An announced
 * `remaining` of zero blocks it until the advertised reset; a reset already in
 * the past frees it again without waiting for a new header.
 */
export function quotaAvailable(account: GroqAccount, now: number): boolean {
  const quota = account.quota;
  if (!quota) return true;
  if (quota.remaining > 0) return true;
  return quota.resetAt !== undefined && quota.resetAt <= now;
}

/**
 * Picks the account that can run this turn soonest, preferring one that needs no
 * wait at all. Ties go to the first account so a run stays predictable.
 * An account that ran out of daily requests reports its reset as the wait, so
 * the caller's bounded budget decides whether to wait or give up.
 */
export function chooseAccount(
  accounts: GroqAccount[],
  cost: number,
  now: number,
  limit = GROQ_TPM_LIMIT,
  model?: string
): TurnPlan {
  if (accounts.length === 0) return { accountIndex: null, waitMs: -1 };

  let bestIndex: number | null = null;
  let bestWait = Number.POSITIVE_INFINITY;

  for (const [index, account] of accounts.entries()) {
    const usageWait = waitForAccount(account.entries, cost, now, limit, model);
    const blockedWait = Math.max(0, (account.blockedUntil ?? 0) - now);
    const quotaWait = quotaAvailable(account, now)
      ? 0
      : Math.max(0, (account.quota?.resetAt ?? 0) - now);
    const wait = usageWait < 0 ? -1 : Math.max(usageWait, blockedWait, quotaWait);
    if (wait === 0) return { accountIndex: index, waitMs: 0 };
    if (wait > 0 && wait < bestWait) {
      bestWait = wait;
      bestIndex = index;
    }
  }

  if (bestIndex === null) return { accountIndex: null, waitMs: -1 };
  return { accountIndex: bestIndex, waitMs: bestWait };
}

/**
 * Records a finished request against the account that ran it. `cached` is what
 * the provider served from its prompt cache: it is stored so the window can
 * charge only the difference.
 */
export function recordUsage(
  account: GroqAccount,
  tokens: number,
  now: number,
  details: { model?: string; cached?: number } = {}
): void {
  account.entries.push({
    at: now,
    tokens,
    model: details.model,
    cached: details.cached && details.cached > 0 ? details.cached : undefined,
  });
  account.entries = account.entries.filter((entry) => now - entry.at < GROQ_WINDOW_MS).slice(-40);
}

/** Parses durations such as `7.66s` or `1m2.5s` into milliseconds. */
export function parseDurationMs(value: string | null | undefined): number | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^(?:(\d+(?:\.\d+)?)m)?(?:(\d+(?:\.\d+)?)s)?$/);
  if (!match || (match[1] === undefined && match[2] === undefined)) return null;
  const minutes = Number(match[1] ?? 0);
  const seconds = Number(match[2] ?? 0);
  return Math.ceil(minutes * 60_000 + seconds * 1000);
}

/**
 * Daily request quota as the response headers report it. Groq documents that
 * `x-ratelimit-*-requests` always refers to requests per day, so the real
 * ceiling arrives with the answer instead of being guessed locally.
 */
export function dailyQuotaFromHeaders(headers: Pick<Headers, "get">, now = Date.now()): DailyQuota | null {
  const limitRaw = headers.get("x-ratelimit-limit-requests")?.trim();
  const remainingRaw = headers.get("x-ratelimit-remaining-requests")?.trim();
  if (!limitRaw || !remainingRaw) return null;

  const limit = Number(limitRaw);
  const remaining = Number(remainingRaw);
  if (!Number.isFinite(limit) || !Number.isFinite(remaining)) return null;

  const resetMs = parseDurationMs(headers.get("x-ratelimit-reset-requests"));
  return {
    limit,
    remaining,
    resetAt: resetMs === null ? undefined : now + resetMs,
  };
}

/** Applies the quota headers of a finished request to its account. */
export function applyQuotaHeaders(account: GroqAccount, headers: Pick<Headers, "get">, now = Date.now()): void {
  const quota = dailyQuotaFromHeaders(headers, now);
  if (quota) account.quota = quota;
}

/** The organization a failure belongs to, so two keys of one account are detected. */
export function organizationFromError(body: string): string | null {
  return body.match(/org_[A-Za-z0-9]+/)?.[0] ?? null;
}

/**
 * Retry delay advertised by Groq. `retry-after` is expressed in seconds;
 * `x-ratelimit-reset-tokens` uses durations such as `7.66s` or `1m2.5s`.
 */
export function groqRetryDelayMs(headers: Pick<Headers, "get">): number | null {
  const retryAfter = headers.get("retry-after")?.trim();
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
  }
  return parseDurationMs(headers.get("x-ratelimit-reset-tokens"));
}

export interface GroqExecutionOptions {
  accounts: GroqAccount[];
  initialAccountIndex: number;
  estimatedCost: number;
  request: (key: string) => Promise<Response>;
  maxAttempts?: number;
  maxWaitMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface GroqExecutionResult {
  response?: Response;
  error?: { status: number; body: string };
  accountIndex: number;
  waitedMs: number;
  attempts: number;
}

/**
 * Executes one logical Groq turn. A 429 consumes an attempt, never invented
 * usage: the response has no `usage`. The advertised reset blocks the affected
 * organization, another organization can run immediately, and waiting is
 * bounded by the caller's remaining budget.
 */
export async function executeGroqRequest(options: GroqExecutionOptions): Promise<GroqExecutionResult> {
  const {
    accounts,
    estimatedCost,
    request,
    maxAttempts = 4,
    maxWaitMs = 180_000,
    now = Date.now,
    sleep = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  } = options;
  let accountIndex = options.initialAccountIndex;
  let waitedMs = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const response = await request(accounts[accountIndex].key);
    // The response is the only source of truth about the daily ceiling.
    applyQuotaHeaders(accounts[accountIndex], response.headers, now());
    if (response.ok) return { response, accountIndex, waitedMs, attempts: attempt };

    const body = await response.text();
    const error = { status: response.status, body };
    if (response.status !== 429 || attempt === maxAttempts) {
      return { error, accountIndex, waitedMs, attempts: attempt };
    }

    const account = accounts[accountIndex];
    const organization = organizationFromError(body);
    if (organization) account.organization = organization;
    const retryDelay = groqRetryDelayMs(response.headers);
    const nowMs = now();

    if (retryDelay !== null) {
      for (const candidate of accounts) {
        if (candidate === account || (organization && candidate.organization === organization)) {
          candidate.blockedUntil = Math.max(candidate.blockedUntil ?? 0, nowMs + retryDelay);
        }
      }
    }

    // Without an advertised delay, retrying the same key immediately would be
    // a blind retry. A different organization is still safe to try.
    const candidates = retryDelay === null
      ? accounts.filter((_, index) => index !== accountIndex)
      : accounts;
    if (candidates.length === 0) return { error, accountIndex, waitedMs, attempts: attempt };

    const plan = chooseAccount(candidates, estimatedCost, nowMs);
    if (plan.accountIndex === null) return { error, accountIndex, waitedMs, attempts: attempt };
    const nextAccount = candidates[plan.accountIndex];
    const nextIndex = accounts.indexOf(nextAccount);

    if (plan.waitMs > 0) {
      if (waitedMs + plan.waitMs > maxWaitMs) {
        return { error, accountIndex, waitedMs, attempts: attempt };
      }
      await sleep(plan.waitMs);
      waitedMs += plan.waitMs;
    }
    accountIndex = nextIndex;
  }

  throw new Error("Groq request exhausted without a result");
}
