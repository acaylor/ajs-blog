import { getCollection, type CollectionEntry } from 'astro:content';

type BlogPost = CollectionEntry<'blog'>;

// Drafts are visible under `astro dev` so authors can preview in-progress posts
// locally, and excluded from production builds, `astro preview`, and RSS.
export const showDrafts = import.meta.env.DEV;

export const byDateDesc = (a: BlogPost, b: BlogPost): number =>
  b.data.date.valueOf() - a.data.date.valueOf();

let cached: BlogPost[] | null = null;

/**
 * Every visible post, newest first. Cached for the life of a production build,
 * so callers share one array: copy it before sorting or otherwise mutating it.
 */
export async function getVisiblePosts(): Promise<BlogPost[]> {
  if (!import.meta.env.DEV && cached) return cached;
  cached = (await getCollection('blog', ({ data }) => showDrafts || !data.draft)).sort(byDateDesc);
  return cached;
}
