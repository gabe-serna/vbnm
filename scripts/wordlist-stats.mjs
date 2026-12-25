// Usage: node scripts/wordlist-stats.mjs
// Prints how many prompts of each length survive various "min words" thresholds.
import { readFileSync } from 'node:fs';

const text = readFileSync(new URL('../assets/words/wordlist.txt', import.meta.url), 'utf8');
const words = new Set(
  text.split(/\r?\n/).map((w) => w.trim().toLowerCase()).filter((w) => /^[a-z]+$/.test(w)),
);
console.log('valid words:', words.size);

for (const len of [2, 3]) {
  const counts = new Map();
  for (const w of words) {
    const seen = new Set();
    for (let i = 0; i + len <= w.length; i++) seen.add(w.slice(i, i + len));
    for (const s of seen) counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  const all = [...counts.values()];
  console.log(`\nlength ${len}: ${counts.size} distinct substrings`);
  for (const t of [1, 10, 25, 50, 100, 150, 200, 300, 500]) {
    console.log(`  >= ${String(t).padStart(3)} words: ${all.filter((c) => c >= t).length}`);
  }
}
