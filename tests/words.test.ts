import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalizeWord, parseWordList } from '../src/game/words';
import { loadRealWordList } from './helpers';

describe('parseWordList', () => {
  it('handles CRLF, blank lines, case, duplicates and non-alphabetic entries', () => {
    const set = parseWordList('Apple\r\nbanana\r\n\r\nbanana\r\ncross-bun\r\nx\r\n  cherry  \r\nnaïve\r\n');
    expect([...set].sort()).toEqual(['apple', 'banana', 'cherry']);
  });

  it('normalizeWord trims and lowercases', () => {
    expect(normalizeWord('  HeLLo ')).toBe('hello');
  });
});

describe('real assets/words/wordlist.txt', () => {
  const path = new URL('../assets/words/wordlist.txt', import.meta.url);

  it('is the expected plain-text file', () => {
    const buf = readFileSync(path);
    expect(statSync(path).size).toBe(542_696);
    expect(buf.includes(0)).toBe(false); // no NUL bytes => text
    expect(buf.every((b) => b < 128)).toBe(true); // pure ASCII
  });

  it('loads into a Set of ~58k lowercase words', () => {
    const words = loadRealWordList();
    expect(words.size).toBe(58_108);
    expect(words.has('aardvark')).toBe(true);
    expect(words.has('cross-bun')).toBe(false);
    expect(words.has('zzzzzz')).toBe(false);
  });
});
