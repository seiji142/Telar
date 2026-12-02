/**
 * Per-probe signals: what the probe itself caused, not what the page already
 * had. Stage 1 could only see geometry, so a probe that triggered a 500 or an
 * uncaught exception left no trace on its own step.
 */

export interface ProbeSignals {
  /** Console errors plus uncaught exceptions seen so far in this viewport. */
  errors: number;
  /** Same-origin requests that ended 4xx/5xx. */
  failures: number;
}

export const NO_SIGNALS: ProbeSignals = { errors: 0, failures: 0 };

/**
 * Counters are cumulative for the viewport, so only the growth belongs to the
 * probe. A negative delta cannot happen and is clamped instead of trusted.
 */
export function signalDelta(before: ProbeSignals | undefined, after: ProbeSignals | undefined): ProbeSignals {
  if (!before || !after) return NO_SIGNALS;
  return {
    errors: Math.max(0, after.errors - before.errors),
    failures: Math.max(0, after.failures - before.failures),
  };
}

export function describeSignals(delta: ProbeSignals): string | null {
  if (delta.errors === 0 && delta.failures === 0) return null;
  const parts: string[] = [];
  if (delta.errors > 0) parts.push(`${delta.errors} error(es) en consola o sin capturar`);
  if (delta.failures > 0) parts.push(`${delta.failures} request(s) del propio origen con 4xx/5xx`);
  return parts.join(" · ");
}
