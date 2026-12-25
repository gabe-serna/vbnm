import type { Rng } from '../util/clock';

export interface PromptOptions {
  /** Prompt lengths to generate (default 2 and 3 letters). */
  lengths: readonly number[];
  /** A prompt is only eligible if it appears in at least this many distinct words. */
  minWords: number;
}

export const DEFAULT_PROMPT_OPTIONS: PromptOptions = { lengths: [2, 3], minWords: 150 };

/** Counts, for every substring of the requested lengths, how many distinct words contain it. */
export function countPrompts(words: Iterable<string>, lengths: readonly number[]): Map<string, number> {
  const counts = new Map<string, number>();
  const uniqueLengths = new Set(lengths);
  for (const w of words instanceof Set ? words : new Set(words)) {
    for (const len of uniqueLengths) {
      const seen = new Set<string>();
      for (let i = 0; i + len <= w.length; i++) seen.add(w.slice(i, i + len));
      for (const s of seen) counts.set(s, (counts.get(s) ?? 0) + 1);
    }
  }
  return counts;
}

export class PromptBank {
  private readonly counts: Map<string, number>;
  private readonly eligible: string[];

  constructor(words: Iterable<string>, readonly options: PromptOptions = DEFAULT_PROMPT_OPTIONS) {
    this.counts = countPrompts(words, options.lengths);
    this.eligible = [...this.counts.entries()]
      .filter(([, n]) => n >= options.minWords)
      .map(([p]) => p)
      .sort();
    if (this.eligible.length === 0) {
      throw new Error(`No prompt appears in >= ${options.minWords} words; lower minWords.`);
    }
  }

  get size(): number {
    return this.eligible.length;
  }

  /** Number of words containing `prompt` (0 if unknown). */
  wordCount(prompt: string): number {
    return this.counts.get(prompt) ?? 0;
  }

  isEligible(prompt: string): boolean {
    return this.wordCount(prompt) >= this.options.minWords;
  }

  /** Pick a random eligible prompt, avoiding any in `avoid` when possible. */
  pick(rng: Rng, avoid: ReadonlySet<string> = new Set()): string {
    for (let attempt = 0; attempt < 20; attempt++) {
      const p = this.eligible[Math.floor(rng() * this.eligible.length)]!;
      if (!avoid.has(p)) return p;
    }
    const available = this.eligible.filter((prompt) => !avoid.has(prompt));
    const pool = available.length ? available : this.eligible;
    return pool[Math.floor(rng() * pool.length)]!;
  }
}
