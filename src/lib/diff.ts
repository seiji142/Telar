export interface DiffLine {
  type: "context" | "removed" | "added";
  oldLine?: number;
  newLine?: number;
  text: string;
}

export function computeSimpleDiff(
  before: string,
  after: string
): {
  lines: DiffLine[];
  added: number;
  removed: number;
} {
  const a = before.split("\n");
  const b = after.split("\n");
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0)
  );
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let added = 0;
  let removed = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      lines.push({ type: "context", oldLine: i + 1, newLine: j + 1, text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ type: "removed", oldLine: i + 1, text: a[i] });
      removed++;
      i++;
    } else {
      lines.push({ type: "added", newLine: j + 1, text: b[j] });
      added++;
      j++;
    }
  }
  while (i < n) {
    lines.push({ type: "removed", oldLine: i + 1, text: a[i] });
    removed++;
    i++;
  }
  while (j < m) {
    lines.push({ type: "added", newLine: j + 1, text: b[j] });
    added++;
    j++;
  }
  return { lines, added, removed };
}
