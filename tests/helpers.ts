import { readFileSync } from 'node:fs';
import { GameEngine } from '../src/game/engine';
import { PromptBank } from '../src/game/prompts';
import type { GameConfig } from '../src/game/types';
import { parseWordList } from '../src/game/words';
import { FakeClock } from '../src/testing/FakeClock';
import { seededRng } from '../src/util/clock';

/** Every word contains "ab", "bl" and "le", so any prompt is answerable with any word. */
export const TINY_WORDS = new Set(['table', 'cable', 'stable', 'fable', 'sable', 'ablest']);

export function tinyBank(): PromptBank {
  return new PromptBank(TINY_WORDS, { lengths: [2], minWords: 3 });
}

export function makeEngine(config: Partial<GameConfig> = {}, seed = 1) {
  const clock = new FakeClock();
  const engine = new GameEngine({
    words: TINY_WORDS,
    prompts: tinyBank(),
    clock,
    rng: seededRng(seed),
    config: { turnMs: 10_000, ...config },
  });
  return { engine, clock };
}

export function loadRealWordList(): Set<string> {
  const text = readFileSync(new URL('../assets/words/wordlist.txt', import.meta.url), 'utf8');
  return parseWordList(text);
}
