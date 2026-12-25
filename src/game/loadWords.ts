import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';

import { DEFAULT_PROMPT_OPTIONS, PromptBank } from './prompts';
import { parseWordList } from './words';

export interface WordData {
  words: ReadonlySet<string>;
  prompts: PromptBank;
}

let cached: Promise<Set<string>> | null = null;

/** Loads assets/words/wordlist.txt once per app run into a Set. */
export function loadWordSet(): Promise<ReadonlySet<string>> {
  cached ??= (async () => {
    const asset = await Asset.fromModule(require('../../assets/words/wordlist.txt') as number).downloadAsync();
    if (!asset.localUri) throw new Error('wordlist asset has no localUri');
    const text = await new File(asset.localUri).text();
    return parseWordList(text);
  })();
  return cached;
}

export async function loadWordData(minWords = DEFAULT_PROMPT_OPTIONS.minWords): Promise<WordData> {
  const words = await loadWordSet();
  return { words, prompts: new PromptBank(words, { ...DEFAULT_PROMPT_OPTIONS, minWords }) };
}
