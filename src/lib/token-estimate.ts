/**
 * Token estimator shared by every local budget and projection.
 *
 * Calibrated 2026-12-15 against Groq's real `usage.prompt_tokens` with
 * `gpt-oss-20b`. Measured chars/token: TypeScript code 4.07, Spanish prose
 * 4.19, JSON alone 2.43, and the actual repair request shape (system prompt +
 * JSON payload carrying a code fragment) 3.46 (3.598 chars → 1.040 tokens).
 * The constant is 3.4: the measured mix with a small margin toward
 * over-estimating, so a local guard errs on the safe side instead of
 * under-counting a JSON-heavy payload.
 */
export const CHARS_PER_TOKEN = 3.4;

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / CHARS_PER_TOKEN));
}
