/**
 * How a repair run is labelled in the history chips.
 *
 * Every chip used to read `FLW-XX ✓`: a failed run carried a check mark and two
 * runs of the same flow were indistinguishable. The label tells the status and
 * the hour instead.
 */

export function runStatusGlyph(status: string): string {
  switch (status) {
    case "verified":
      return "✓";
    case "partial":
      return "◐";
    case "failed":
      return "✗";
    case "no_changes":
      return "·";
    case "reverted":
      return "↺";
    default:
      return "?";
  }
}

function clockOf(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** Status glyph plus the local hour when the record carries a date. */
export function runChipLabel(run: { status: string; createdAt?: string | Date | null }): string {
  const glyph = runStatusGlyph(run.status);
  const clock = clockOf(run.createdAt);
  return clock ? `${glyph} ${clock}` : glyph;
}
