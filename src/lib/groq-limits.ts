/**
 * Conservative local budget for a repair request, below the model's 8K TPM
 * ceiling. It leaves headroom for the request envelope and real completion
 * usage; Groq does not document a `max_tokens` reservation as measured usage.
 * Old tool outputs are pruned because every turn resends the conversation.
 */
export const GROQ_REQUEST_TOKEN_BUDGET = 7000;

/** Same divisor the rest of the app uses; no tokenizer needed for a guard. */
const CHARS_PER_TOKEN = 3.7;

const SHRUNK_TOOL_OUTPUT = JSON.stringify({
  shortened: true,
  nota: "Tramo omitido para entrar en el presupuesto. Pedí de nuevo el rango exacto si lo necesitás.",
});

export interface ChatMessageLike {
  role: string;
  content: string | null;
  tool_calls?: Array<{ function?: { name?: string; arguments?: string } }>;
}

export function estimateMessageTokens(messages: ChatMessageLike[]): number {
  let chars = 0;
  for (const message of messages) {
    chars += message.content?.length ?? 0;
    for (const call of message.tool_calls ?? []) {
      chars += call.function?.name?.length ?? 0;
      chars += call.function?.arguments?.length ?? 0;
    }
  }
  return Math.ceil(chars / CHARS_PER_TOKEN);
}

export interface FittedHistory<T> {
  messages: T[];
  /** Tool outputs that had to be shortened to fit. */
  shrunk: number;
  /** True when even an empty tool history does not fit the budget. */
  exceeded: boolean;
}

/**
 * Fits the conversation under the request budget **without rewriting its past**.
 *
 * The provider caches an exact prompt prefix, and cached tokens do not count
 * against its rate limit. Rewriting the middle of the conversation — what the
 * old pruner did — invalidated that cache exactly when a run grew, which is
 * when the cache is worth the most. So the newest tool outputs are the ones
 * that give way: the prefix stays byte-identical and only the tail changes.
 *
 * A conversation whose system prompt and diagnostic alone exceed the budget is
 * reported as `exceeded` instead of being sent to be rejected: the caller
 * closes the run and says why.
 */
export function fitHistoryToBudget<T extends ChatMessageLike>(
  messages: T[],
  promptBudgetTokens: number
): FittedHistory<T> {
  if (estimateMessageTokens(messages) <= promptBudgetTokens) {
    return { messages, shrunk: 0, exceeded: false };
  }

  const copy = messages.map((message) => ({ ...message }));
  let shrunk = 0;

  for (let index = copy.length - 1; index >= 0; index -= 1) {
    const message = copy[index];
    if (message.role !== "tool") continue;
    if (message.content === SHRUNK_TOOL_OUTPUT) continue;
    message.content = SHRUNK_TOOL_OUTPUT;
    shrunk += 1;
    if (estimateMessageTokens(copy) <= promptBudgetTokens) break;
  }

  return {
    messages: copy,
    shrunk,
    exceeded: estimateMessageTokens(copy) > promptBudgetTokens,
  };
}

/** Human-readable reason taken from a Groq error body, without secrets. */
export function describeGroqError(status: number, body: string): string {
  const match = body.match(/"message"\s*:\s*"([^"]{0,240})"/);
  const detail = match?.[1] ?? body.slice(0, 160);
  return `Groq HTTP ${status}: ${detail}`;
}
