import { getCollection, type CollectionEntry } from 'astro:content';

// Drafts are visible under `astro dev` so authors can preview in-progress posts
// locally, and excluded from production builds, `astro preview`, and RSS.
export const showDrafts = import.meta.env.DEV;

export async function getVisiblePosts(): Promise<CollectionEntry<'blog'>[]> {
  return getCollection('blog', ({ data }) => showDrafts || !data.draft);
}
