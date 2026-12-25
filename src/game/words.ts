/**
 * Word list parsing. Pure (no I/O) so it is unit-testable on Windows.
 * The source file is plain ASCII, one word per line, CRLF line endings,
 * and contains a duplicate and a hyphenated entry, so we normalise defensively.
 */
export function parseWordList(text: string): Set<string> {
  const words = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const w = line.trim().toLowerCase();
    if (w.length >= 2 && /^[a-z]+$/.test(w)) words.add(w);
  }
  return words;
}

export function normalizeWord(raw: string): string {
  return raw.trim().toLowerCase();
}
