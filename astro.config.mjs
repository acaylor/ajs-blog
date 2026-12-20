import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { flushOptimizedImages } from './src/utils/images.ts';

const site = process.env.SITE_URL ?? process.env.URL ?? 'https://blog.ayjc.net';

// Wraps each highlighted <pre> in <div class="code-block"> with a copy button
// at build time; CopyCode.astro styles it and handles the click. The wrapper is
// the positioning context so the button stays pinned while the <pre> scrolls
// horizontally. Every code block in a post goes through Shiki, so this covers
// all of them (only fences in Astro's excluded languages, e.g. `math`, skip it).
// Buttons ship `hidden` and CopyCode's script reveals them, so pages without
// JavaScript don't get visible buttons that do nothing.
const codeBlockWrapper = {
  name: 'code-block-wrapper',
  root(root) {
    root.children = root.children.map((node) =>
      node.type === 'element' && node.tagName === 'pre'
        ? {
            type: 'element',
            tagName: 'div',
            properties: { className: ['code-block'] },
            children: [
              node,
              {
                type: 'element',
                tagName: 'button',
                properties: {
                  type: 'button',
                  className: ['copy-btn'],
                  ariaLabel: 'Copy code to clipboard',
                  hidden: true,
                },
                children: [{ type: 'text', value: 'copy' }],
              },
            ],
          }
        : node,
    );
  },
};

const thumbIntegration = {
  name: 'ajs-blog-thumbs',
  hooks: {
    'astro:build:done': async ({ dir }) => {
      await flushOptimizedImages(fileURLToPath(dir));
    },
  },
};

export default defineConfig({
  site,
  compressHTML: true,
  // Production (AWS Amplify / S3+CloudFront) serves directory-format output
  // and 301s the no-slash form. Astro's default ('ignore') lets the dev
  // server accept both, which is how no-slash internal links drifted in
  // unnoticed. 'always' makes dev fail the same way production redirects,
  // so bad internal links surface locally.
  trailingSlash: 'always',
  integrations: [sitemap(), thumbIntegration],
  server: {
    host: true,
  },
  markdown: {
    shikiConfig: {
      themes: {
        light: 'solarized-light',
        dark: 'monokai',
      },
      transformers: [codeBlockWrapper],
    },
  },
});
