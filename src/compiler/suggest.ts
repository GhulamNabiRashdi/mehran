// "Did you mean ...?" for misspelled keywords and names, using edit distance.
// Roman Sindhi has no fixed spelling (jekadahen, jekdahen, jekadhen), so this matters.

import { KEYWORDS, SINDHI, SINDHI_BUILTINS } from "./lexer.ts";

export function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length];
}

/** The closest candidate, if it is near enough to be a likely typo. */
export function closest(word: string, candidates: Iterable<string>): string | undefined {
  if (word.length < 3) return undefined;
  const limit = word.length <= 4 ? 1 : word.length <= 8 ? 2 : 3;
  let best: string | undefined, bestD = Infinity;
  for (const c of candidates) {
    if (c === word || Math.abs(c.length - word.length) > limit) continue;
    const d = editDistance(word.toLowerCase(), c.toLowerCase());
    if (d < bestD) { best = c; bestD = d; }
  }
  return bestD <= limit ? best : undefined;
}

/** Every keyword in both languages, for typo hints. */
export const ALL_KEYWORDS: string[] = [...KEYWORDS, ...Object.keys(SINDHI), ...Object.keys(SINDHI_BUILTINS)];

/** "'jekadahen' (if)" for a Sindhi word, "'while'" for an English one. */
export function nameKeyword(word: string): string {
  const en = SINDHI[word] ?? SINDHI_BUILTINS[word];
  return en ? `'${word}' (${en})` : `'${word}'`;
}
