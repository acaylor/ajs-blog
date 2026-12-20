import rss from '@astrojs/rss';
import { getCollection } from 'astro:content';
import type { APIContext } from 'astro';
import { byDateDesc } from '../utils/posts';

export async function GET(context: APIContext) {
  // Not getVisiblePosts(): the feed never carries drafts, even under `astro dev`.
  const posts = (await getCollection('blog', ({ data }) => !data.draft)).sort(byDateDesc);

  return rss({
    title: "AJ's Blog",
    description: 'A personal blog focused on software, technology, and the cloud',
    site: context.site!,
    items: posts.map((post) => ({
      title: post.data.title,
      pubDate: post.data.date,
      description: post.data.description,
      link: `/posts/${post.id}`,
    })),
  });
}
