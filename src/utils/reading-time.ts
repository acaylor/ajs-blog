const WORDS_PER_MINUTE = 200;

/** Whitespace-separated words; an empty or blank string has none. */
export function countWords(text = ''): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** e.g. "6 min", never less than 1. */
export function formatReadingTime(words: number): string {
  return `${Math.max(1, Math.round(words / WORDS_PER_MINUTE))} min`;
}

export function getReadingTime(content = ''): string {
  return formatReadingTime(countWords(content));
}
