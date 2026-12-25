import { describe, expect, it } from 'vitest';
import { countPrompts, PromptBank } from '../src/game/prompts';
import { seededRng } from '../src/util/clock';
import { loadRealWordList } from './helpers';

describe('countPrompts', () => {
  it('counts each word once per substring, even if the substring repeats', () => {
    const c = countPrompts(['banana'], [2]);
    expect(c.get('an')).toBe(1); // appears twice in "banana" but counts once
    expect(c.get('na')).toBe(1);
    expect(c.get('ba')).toBe(1);
  });

  it('supports several lengths', () => {
    const c = countPrompts(['table'], [2, 3]);
    expect(c.get('ab')).toBe(1);
    expect(c.get('abl')).toBe(1);
    expect(c.get('able')).toBeUndefined();
  });
});

describe('PromptBank', () => {
  const words = ['table', 'cable', 'stable', 'fable', 'zebra'];

  it('only offers prompts that meet the minimum word threshold', () => {
    const bank = new PromptBank(words, { lengths: [2], minWords: 4 });
    const rng = seededRng(7);
    for (let i = 0; i < 200; i++) {
      const p = bank.pick(rng);
      expect(bank.wordCount(p)).toBeGreaterThanOrEqual(4);
    }
    expect(bank.isEligible('ze')).toBe(false);
    expect(bank.isEligible('ab')).toBe(true);
  });

  it('threshold is configurable: raising it shrinks the pool', () => {
    const low = new PromptBank(words, { lengths: [2], minWords: 1 });
    const high = new PromptBank(words, { lengths: [2], minWords: 4 });
    expect(low.size).toBeGreaterThan(high.size);
  });

  it('throws when no prompt can satisfy the threshold', () => {
    expect(() => new PromptBank(words, { lengths: [2], minWords: 99 })).toThrow(/lower minWords/);
  });

  it('avoids recently used prompts when it can', () => {
    const bank = new PromptBank(words, { lengths: [2], minWords: 4 }); // ab, bl, le
    const avoid = new Set(['ab', 'bl']);
    const rng = seededRng(3);
    for (let i = 0; i < 50; i++) expect(bank.pick(rng, avoid)).toBe('le');
  });
});

describe('PromptBank on the real word list', () => {
  const words = loadRealWordList();

  it('default threshold (150) yields 2- and 3-letter prompts, all fair', () => {
    const bank = new PromptBank(words);
    expect(bank.size).toBeGreaterThan(500);
    const rng = seededRng(42);
    const lengths = new Set<number>();
    for (let i = 0; i < 500; i++) {
      const p = bank.pick(rng);
      lengths.add(p.length);
      expect(bank.wordCount(p)).toBeGreaterThanOrEqual(150);
      expect(p).toMatch(/^[a-z]{2,3}$/);
    }
    expect([...lengths].sort()).toEqual([2, 3]);
  });

  it('every prompt has at least minWords actual matching words', () => {
    const bank = new PromptBank(words, { lengths: [3], minWords: 300 });
    const rng = seededRng(9);
    for (let i = 0; i < 10; i++) {
      const p = bank.pick(rng);
      let n = 0;
      for (const w of words) if (w.includes(p)) n++;
      expect(n).toBe(bank.wordCount(p));
      expect(n).toBeGreaterThanOrEqual(300);
    }
  });
});
