/**
 * Tokens a single file read may add to the repair prompt.
 *
 * The repair agent used to hand the model an entire file per `read_file`, so a
 * 12k-token script arrived whole on the first call and a larger one would have
 * been rejected by the API with no explanation. Reading a bounded window keeps
 * one read predictable for a 300-line stylesheet and a 5,000-line script alike.
 */
export const FILE_WINDOW_TOKENS = 2500;

/** Same divisor the mapper uses to estimate tokens without a tokenizer. */
const CHARS_PER_TOKEN = 3.7;

/** How much of the file to show before the anchor line when no range is asked. */
const ANCHOR_LEAD_LINES = 20;

export interface FileWindowInput {
  /** 1-based first line the caller asked for. */
  startLine?: number;
  /** 1-based last line the caller asked for. */
  endLine?: number;
  /** Line the diagnostic already points at, used when no range was asked. */
  anchorLine?: number;
  /** 1-based character offset inside a long line, provided by nextStartChar. */
  startChar?: number;
  /** Overrides the default budget; mostly for tests. */
  maxTokens?: number;
}

export interface FileWindow {
  content: string;
  startLine: number;
  endLine: number;
  totalLines: number;
  /** True when the caller's request was cut to fit the budget. */
  truncated: boolean;
  /** Character coordinates are present when one line needs several windows. */
  startChar?: number;
  endChar?: number;
  totalChars?: number;
  nextStartChar?: number;
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/**
 * Returns the slice of `content` a repair turn should see.
 *
 * A whole file is returned only when it fits the budget, so small files behave
 * exactly as before. Larger ones are cut to a window that starts where the
 * caller asked or around the diagnostic line, and `truncated` says so instead
 * of silently pretending the window is the file.
 */
export function readFileWindow(content: string, input: FileWindowInput = {}): FileWindow {
  const lines = content.split("\n");
  const totalLines = lines.length;
  const budget = input.maxTokens ?? FILE_WINDOW_TOKENS;

  const requestedStart = input.startLine;
  const requestedEnd = input.endLine;
  const hasStart = typeof requestedStart === "number" && Number.isFinite(requestedStart) && requestedStart >= 1;
  const hasEnd = typeof requestedEnd === "number" && Number.isFinite(requestedEnd) && requestedEnd >= 1;
  const hasValidRange = (hasStart || hasEnd) && (!hasStart || !hasEnd || requestedEnd >= requestedStart);

  let startLine = hasValidRange && hasStart ? Math.min(Math.floor(requestedStart), totalLines) : 1;

  if (!hasValidRange && typeof input.anchorLine === "number" && Number.isFinite(input.anchorLine)) {
    const anchor = Math.min(Math.max(Math.floor(input.anchorLine), 1), totalLines);
    startLine = Math.max(1, anchor - ANCHOR_LEAD_LINES);
  }

  let endLine = hasValidRange && hasEnd ? Math.min(Math.floor(requestedEnd), totalLines) : totalLines;

  const sliceFrom = (from: number, to: number) => lines.slice(from - 1, to).join("\n");
  if (estimateTokens(sliceFrom(startLine, endLine)) <= budget) {
    return { content: sliceFrom(startLine, endLine), startLine, endLine, totalLines, truncated: false };
  }

  let cut = startLine - 1;
  let accumulated = 0;
  for (let line = startLine; line <= endLine; line += 1) {
    const cost = estimateTokens(lines[line - 1]) + 1;
    if (accumulated + cost > budget) break;
    accumulated += cost;
    cut = line;
  }

  // Minified files can put the whole program on one line. Returning that line
  // whole would bypass the budget precisely for the files that need it most.
  if (cut < startLine) {
    const line = lines[startLine - 1];
    const requestedChar = input.startChar;
    const startChar = typeof requestedChar === "number" && Number.isFinite(requestedChar) && requestedChar >= 1
      ? Math.min(Math.floor(requestedChar), line.length)
      : 1;
    const maxChars = Math.max(1, Math.floor(budget * CHARS_PER_TOKEN));
    const content = line.slice(startChar - 1, startChar - 1 + maxChars);
    const endChar = startChar + content.length - 1;
    const hasMore = endChar < line.length;
    return {
      content,
      startLine,
      endLine: startLine,
      totalLines,
      truncated: hasMore,
      startChar,
      endChar,
      totalChars: line.length,
      nextStartChar: hasMore ? endChar + 1 : undefined,
    };
  }

  return {
    content: sliceFrom(startLine, cut),
    startLine,
    endLine: cut,
    totalLines,
    truncated: cut < endLine,
  };
}
