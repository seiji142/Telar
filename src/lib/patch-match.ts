/**
 * Locates a model-authored `search` block inside a file.
 *
 * The model never sees the file's line endings, so it writes LF. A Windows
 * checkout has CRLF, and an exact `includes` then fails on a block that is
 * character-for-character the right lines — measured on the :3300 fixtures:
 * two patch attempts rejected with "sin coincidencia exacta" over a block that
 * differed only in `\n` vs `\r\n`.
 *
 * The match tolerates that difference without rewriting the file: the
 * replacement adopts the file's own line ending, so the diff stays one rule.
 */

export interface PatchMatch {
  index: number;
  length: number;
  /** Replacement text already expressed in the file's line ending. */
  replacement: string;
}

function withLineEnding(text: string, eol: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r?\n/g, eol);
}

export function locatePatchBlock(content: string, search: string, replace: string): PatchMatch | null {
  if (!search) return null;

  const exact = content.indexOf(search);
  if (exact >= 0) {
    return { index: exact, length: search.length, replacement: replace };
  }

  // Only a needle with line breaks can differ this way; a one-line rule that
  // does not match is genuinely a wrong block.
  if (!search.includes("\n")) return null;

  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const searchInFileEol = withLineEnding(search, eol);
  const index = content.indexOf(searchInFileEol);
  if (index < 0) return null;

  return {
    index,
    length: searchInFileEol.length,
    replacement: withLineEnding(replace, eol),
  };
}
