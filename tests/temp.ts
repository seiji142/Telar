import { rmSync } from "node:fs";

/**
 * Windows keeps a handle on a just-written file for a moment (the antivirus or
 * the indexer, and `sharp` while it finishes). A plain `rmSync` then fails with
 * EPERM inside a `finally`, and the red lands on a test that actually passed.
 * `maxRetries` is the platform's own answer to that race; the assertions above
 * stay untouched.
 */
export function removeTempDir(directory: string): void {
  rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
