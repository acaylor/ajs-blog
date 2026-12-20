import type { CollectionEntry } from 'astro:content';

type BlogPost = CollectionEntry<'blog'>;

/** Whole-list facts for the journalctl header and per-year separators. */
export interface JournalSummary {
  first: string;
  last: string;
  total: number;
  /** entries per year, e.g. { "2025": 41 } */
  years: Record<string, number>;
}

export function journalSummary(posts: BlogPost[]): JournalSummary {
  let first = Infinity;
  let last = -Infinity;
  const years: Record<string, number> = {};
  for (const p of posts) {
    const t = p.data.date.valueOf();
    if (t < first) first = t;
    if (t > last) last = t;
    const y = String(p.data.date.getUTCFullYear());
    years[y] = (years[y] ?? 0) + 1;
  }
  return {
    first: new Date(first).toISOString().slice(0, 10),
    last: new Date(last).toISOString().slice(0, 10),
    total: posts.length,
    years,
  };
}
