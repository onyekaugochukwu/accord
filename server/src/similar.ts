import { STOPWORDS } from './search-text.js';

function words(text: string): Set<string> {
  const found = text
    .toLowerCase()
    .replace(/(^|\s)@\S+/g, ' ')
    .match(/[\p{L}\p{M}]+|\p{N}+/gu);
  return new Set(
    (found ?? [])
      .filter((word) => /\p{N}/u.test(word) || (word.length >= 3 && !STOPWORDS.has(word)))
      .map((word) => (word.length > 3 ? word.replace(/s$/, '') : word)),
  );
}

/**
 * Earlier questions that look like the one being typed, best first. It compares words only, so it is
 * instant and free. Rare words count for more than common ones.
 */
export function rankSimilar<T extends { question: string }>(text: string, earlier: T[], limit = 2): T[] {
  const asked = words(text);
  if (!asked.size) return [];
  const candidates = earlier.map((item) => ({ item, words: words(item.question) }));
  const seenIn = new Map<string, number>();
  for (const candidate of candidates) {
    for (const word of candidate.words) seenIn.set(word, (seenIn.get(word) ?? 0) + 1);
  }
  const weigh = (list: Iterable<string>) => {
    let total = 0;
    for (const word of list) total += Math.log(2 + candidates.length / (seenIn.get(word) ?? 1));
    return total;
  };
  const isNumber = (word: string) => /^\p{N}/u.test(word);
  const askedWeight = weigh(asked);

  return candidates
    .map((candidate) => {
      const shared = [...asked].filter((word) => candidate.words.has(word));
      const numbers = [...candidate.words].filter(isNumber);
      // "Module 3" must not be answered with the answer for "module 2".
      const otherNumber =
        numbers.length > 0 && [...asked].some(isNumber) && !numbers.some((number) => asked.has(number));
      const sharedWeight = shared.some((word) => !isNumber(word)) && !otherNumber ? weigh(shared) : 0;
      return {
        item: candidate.item,
        covered: sharedWeight / askedWeight,
        overlap: (2 * sharedWeight) / (askedWeight + weigh(candidate.words)),
      };
    })
    .filter((match) => match.covered >= 0.6 && match.overlap >= 0.4)
    .sort((a, b) => b.overlap - a.overlap)
    .slice(0, limit)
    .map((match) => match.item);
}
