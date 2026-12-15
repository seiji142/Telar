/**
 * Patterns the static fallback uses when there is no browser to measure with.
 *
 * The old regex `width:\s*[5-9]\d\dpx` also matched `max-width: 720px` (the
 * substring `width: 720px` sits inside `max-width: 720px`), so the fallback
 * invented an overflow for a perfectly valid max-width rule. A real fixed
 * width only counts when `width:` is not part of another property name.
 */

/** `width: 450px`..`width: 999px` (a fixed width wide enough to overflow 375px). */
export function isWideFixedWidthRule(line: string): boolean {
  const pattern = /(^|[^-\w])width:\s*(\d+)px/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(line)) !== null) {
    if (Number(match[2]) >= 450) return true;
  }
  return false;
}

/** A line the static fallback may treat as an obvious defect without a browser. */
export function heuristicDefectLine(line: string): boolean {
  return /TODO_BUG|throw new Error\(|undefined\.toFixed/.test(line) || isWideFixedWidthRule(line);
}
