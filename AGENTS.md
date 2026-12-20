# AGENTS.md

This file provides guidance to coding agents working in this repository.

Notes for future agents working in this repo. The codebase is small enough that you can read the code; this file documents the parts that are not obvious from reading.

## What this is

A personal blog. Astro 6 + TypeScript, static content collections under `src/content/blog/`, built to `dist/`. CI runs on GitLab; PRs/MRs land on `main`.

**Production is AWS Amplify** (S3 + CloudFront), built from `amplify.yml`. The nginx/Docker image published to the GitLab Container Registry is for local and test hosting — **`nginx.conf` has no effect on production.** Redirects and 404 handling for real users are Amplify app-level rules, which Amplify keeps outside the repo; the intended set is committed to `amplify-redirects.json`. Change the two together, or test hosting and production will disagree about routing. See `docs/deployment.md`.

`docs/development.md` and `docs/deployment.md` cover the basics; this file covers the project-specific gotchas you cannot infer from the code.

## Toolchain

- Node 26 LTS (`.nvmrc`). Pinned in four places that move together — see "Node version" in `docs/deployment.md`.
- pnpm 12; the exact version is `packageManager` in `package.json`, and nowhere else. CI and the Dockerfile run `npm install -g pnpm@12` and pnpm switches itself to the pinned version. No corepack — Node 25+ doesn't bundle it; don't reintroduce `corepack enable`.
- git LFS (required — see "Git LFS" below)
- lychee (Rust binary; install locally for link checks: `brew install lychee`)

## Running locally

```bash
pnpm install                # one-time
pnpm run dev                # http://localhost:4321 (and on LAN)
pnpm run build              # static build to dist/
pnpm run preview            # serves dist/ at 4321 (no dev toolbar)
```

## CI parity — run these before opening an MR

CI is split across two jobs. The exact commands you should run locally to match:

```bash
# what the `lint` CI job does
pnpm run lint               # eslint
pnpm run check              # astro check (TS + Astro diagnostics)
pnpm run format:check       # prettier

# what the `build_and_verify` CI job does
pnpm run build              # produces dist/
pnpm run a11y               # html-validate against dist/**/*.html
pnpm run check:links        # no internal link costs a redirect hop, or points nowhere
lychee --offline --root-dir "$PWD/dist" --config lychee.toml 'dist/**/*.html'
```

All seven commands must exit clean. The lychee baseline (`lychee.toml` `exclude` list) is **empty** and should stay that way — fix the underlying link rather than add a suppression.

## Project layout

```
src/
  content/blog/        # markdown posts; `draft: true` excludes from build
  components/          # see "Design system" below
  layouts/             # BaseLayout (chrome), PostLayout (post grid + TOC), JournalLayout (paginated lists)
  pages/               # routes
  styles/
    global.css         # dmesg tokens, font import, base elements, print
    patterns.css       # primitives (.banner, .module, .unit, .entry, etc.)
  utils/reading-time.ts
public/
  images/              # all images are LFS-tracked
mockups/               # gitignored — design source-of-truth, do not commit
docs/                  # contributor docs (development, deployment, migration)
```

## Design system: dmesg / boot-log

The site uses a "Linux boot log" visual direction. Tokens live in `src/styles/global.css`; primitives in `src/styles/patterns.css`. The contract:

- **Sharp corners everywhere.** No `border-radius` tokens. Adding rounded corners breaks the visual conceit.
- **Two typefaces, split by job.** DM Mono (`--font-mono`) is the chrome: header, banner, page titles on list/index pages, metadata, tags, TOC, tables, code blocks and their copy button, and the amber `##` heading-level markers. Literata (`--font-read`, `@fontsource-variable/literata`) is the reading layer: the post title and everything in `.prose` except code, tables, captions and `kbd` — paragraphs, lists, blockquotes, `h2`–`h4`. Outside posts, prose paragraphs opt in with `p.log.read` (the about page) and the page passes `readingFont` to `BaseLayout` so Literata is preloaded. Long passages in monospace were tiring to read; use the serif for sentences people read, not for chrome, lists of facts or data. Anything inside `.prose` that uses `font: inherit` (e.g. CopyCode's button) picks up the serif unless its container is pinned back to `--font-mono`. Both are preloaded in `BaseLayout.astro` (Literata only on posts and `readingFont` pages). DM Mono ligatures are off (`font-feature-settings: 'liga' 0`) so arrows in code render as literal `->` rather than the `→` glyph.
- **Text measure.** `.prose` text blocks are capped at `38em`; code blocks, tables and images use the full column. Page width is one token, `--page-width` (rem, not `ch` — `ch` resolves per element font-size, which previously made the header and content different widths). Post pages widen it via `body.is-post`.
- **Every log line tells the truth.** Lean into the terminal theme on the chrome and index pages, but every device must report a real fact, computed at build time: boot lines on home count real posts/words/tags; `[ OK ]`/`[NOTE]`/`[WARN]` on posts reflect word count, the `updated` date, and whether the post is over two years stale; timestamps (`src/utils/log-clock.ts`) are real elapsed render time since the page's Banner started the clock; `●`/`○` unit markers come from `src/utils/post-state.ts`; `-- Reboot: YYYY --` separators count real entries; the `top` header on /tags and `df` table on /categories are real figures (their tooltips say what the numbers mean). Don't add a status line, count, or timestamp that isn't derived from data. The one deliberate exception is the 404 kernel panic, which is an obvious joke. Keep the reading layer (post body, about paragraphs) calm. Still avoid all-caps labels, `→` prefixes on links, and bordered tag chips (tags render as plain `#slug`).
- **Every text token passes WCAG AA.** `--fg-faint`, `--amber`, `--warn` etc. all clear 4.5:1 on `--bg`, `--bg-deep` and `--bg-card` in both themes — the 3:1 threshold only applies to large text and non-text UI, and status tags like `[INFO]` are 12px text. Light `--amber` is `#985a00` (4.6:1 on the darkest light surface); `.prose a` keeps the stronger `--amber-strong` (`#8a5300`) for body links. If you change a token, re-check it against all three surfaces in both themes. Interactive targets are at least 24px tall in the header and on touch screens (WCAG 2.5.8); a skip link precedes the header.
- **Short-form CSS variables.** `--bg`, `--fg`, `--amber`, `--rule`, `--ok`, `--warn`, `--note`. Do not introduce parallel long-form tokens.
- **Shiki dual themes**: `solarized-light` / `monokai`, controlled by `[data-theme='dark']` in `global.css`. No client-side theme-swap logic.

### Components

- `BaseLayout.astro` header — a tmux status line: session, window list (`0:home 1:posts* …`, current window flagged `*`), then the reading gauge on posts (`[ OK ] reached end of post` at the bottom), the build clock in tmux's `status-right` format, and the theme toggle (`:set bg=dark`). Deliberately quiet: `--bg-deep` with a hairline rule and faint text, green only on the session name. Not tmux's default solid green bar, which read as the loudest thing on the page. It stays one line at every width by shedding parts as it narrows (the window list scrolls without a visible scrollbar, so anything that squeezes it hides nav): the clock goes at ≤1023px, the session name and text gauge at ≤800px (the gauge becomes a 2px amber line along the header's bottom edge), and window numbers and the toggle's `:set` at ≤640px. If you add anything to the bar, re-check that the window list fits from 320px to 1440px.
- `Banner.astro` — boot banner at the top of every page. Props: `command`, `lines` (extra log lines), `status`, `showPreamble`. On home, rows stream in once per session (`html.booting`, set in BaseLayout's head script; off under reduced motion).
- `Module.astro` — section divider `[ts] ── name (count) ──────`. Props: `name`, optional `count` (a real figure), optional `id`.
- `Prompt.astro` — trailing prompt at the bottom of every page. Types out a rotating list of fake commands (`tail -f /var/log/blog.log`, `journalctl -u aj-blog.service`, …). The message list is a JS array at the top of the component — edit there. Respects `prefers-reduced-motion`.
- `PostCard.astro` — `systemctl status`-style `.unit` block, used on home: `●` state marker (green new <30d, amber updated <30d, grey `○` older), `Active:`, `CGroup:` (categories), `Tags:`.
- `JournalList.astro` — journalctl list for `/posts` and tag/category pages: `-- Journal begins … --` header and `-- Reboot: YYYY (n entries) --` year separators. Needs a `journal` summary from `journalSummary()` in `getStaticPaths` props.
- `JournalLayout.astro` (in `layouts/`) — the whole paginated journal page shared by `/posts`, `/tags/<tag>` and `/categories/<category>`: banner, heading, module divider, `JournalList`, pager, prompt. Each route keeps its own `getStaticPaths` and passes the title, banner command, heading and optional back link.
- `PostEntry.astro` — compact `.entry` row, used on `/posts` and all paginated list pages.
- `Pagination.astro` — numeric bordered-pill pager. Requires a `basePath` prop.
- `CopyCode.astro` — styles and the click handler for code-block copy buttons. The `<div class="code-block">` wrapper and its `<button class="copy-btn">` are added at build time by the `codeBlockWrapper` Shiki transformer in `astro.config.mjs`, so only fenced code that Shiki highlights gets one.
- `ShareButtons.astro`, `TableOfContents.astro`, `ThemeToggle.astro` — see source.

### Mockups

`mockups/REFACTOR.md` is the design contract; `mockups/dmesg.css` and the per-page HTML files (`home-c-dmesg.html`, `post-final.html`, etc.) are the visual source-of-truth. The directory is `.gitignored` — do not stage it. When updating the design system, update the mockups in lockstep so the next refactor has a current reference.

## Content

Posts live in `src/content/blog/`. Frontmatter schema is enforced by `src/content.config.ts` (Zod). Required fields: `title`, `date`. Common optional fields: `description`, `tags[]`, `categories[]`, `image`, `author`, `draft`, `updated`.

- `draft: true` hides the post from production builds, `pnpm run preview`, and `/rss.xml`, while `pnpm run dev` displays drafts with `[WARN]` / `inactive (draft)` / `[draft]` markers via `getVisiblePosts()` in `src/utils/posts.ts`. Use it for in-progress posts.
- Posts use root-relative links (`/posts/foo/`, `/images/foo.png`, `/tags/foo/`). Lychee verifies these against `dist/`. **Keep the trailing slash** — production 301s `/posts/foo` to `/posts/foo/`, so omitting it costs a redirect hop on every visit.
- **Never build a taxonomy URL from the raw frontmatter term.** Always go through `slugify()` in `src/utils/slug.ts`. The term `Software Development` lives in frontmatter but its URL is `/categories/software-development/`. This reproduces Hugo's pre-migration slug rules; bypassing it re-breaks the URLs Google has indexed and reintroduces `%20` in paths. Terms differing only by case or separator (`macOS`/`macos`) intentionally collapse to one route — `groupBySlug()` in `src/utils/taxonomy.ts` aggregates their posts and picks the most-used spelling as the display label.
- For keyboard input in posts, use `<kbd>SPACE</kbd>` — **not** `<key>SPACE</key>`. `<key>` is not a valid HTML element name; `html-validate` will fail. (Historical note: every existing occurrence of `<key>` was migrated to `<kbd>` in May 2026.)
- Heading slugs are auto-generated by rehype-slug. `valid-id` runs in `relaxed` mode (HTML5-permissive) so headings can start with digits.

## Git LFS

**All image files (`*.png`, `*.jpg`, `*.ico`, `*.gif`, `*.svg`) are tracked through LFS.** See `.gitattributes`. When adding any image asset:

1. Confirm `.gitattributes` already has the rule for that extension. If not, **add the rule in a separate commit first** (or use `git lfs track '*.ext'`), then add the asset in a follow-up commit. Reason: `git add` consults `.gitattributes` from the _current index state_, so a `.gitattributes` change staged in the same commit as a matching file will not trigger LFS smudge/clean for that file. The file ends up committed as a raw blob.
2. After staging, run `git lfs ls-files | rg <filename>` to verify it's actually in LFS. If it's missing from that output, the file was committed as a raw blob and needs to be migrated.

### Recovering from "file committed as raw blob instead of LFS"

The fix is `git lfs migrate import`. **There is a sharp edge here.** With only `--include-ref=refs/heads/<feature-branch>`, migrate walks all reachable history from that ref — including everything on `main`. Result: every commit on the branch gets re-SHA'd, and the branch's merge base with `origin/main` disappears. The MR will report `cannot_be_merged` with no apparent conflict.

The correct invocation on a feature branch:

```bash
git lfs migrate import \
  --include='*.svg' \
  --include-ref=refs/heads/<feature-branch> \
  --exclude-ref=refs/remotes/origin/main
```

Or use `--no-rewrite` to add a single fix-up commit on top instead of rewriting history.

If you've already over-rewritten and lost the merge base, recover with:

```bash
# replay just the unique commits onto origin/main
git rebase --onto origin/main <old-parent-sha> <feature-branch>
```

**Then run `git show HEAD --stat`.** If the top commit is empty, git's cherry-pick decided a patch was "already applied" via tree comparison (this happens when the rewritten history mid-rebase already has the change baked in). Re-apply the change manually and `git commit --amend`.

After any LFS work, force-push with `--force-with-lease` (never plain `--force`).

## Screenshots with Playwright

Useful for the dmesg-refactor post and for any future visual-comparison work. The repo does **not** depend on Playwright — install it sandboxed so the main `package.json` / `node_modules` are not touched:

```bash
# in a separate temp dir, not in the repo
mkdir /tmp/screenshot-script && cd /tmp/screenshot-script
npm init -y > /dev/null
pnpm install playwright
/tmp/screenshot-script/node_modules/.bin/playwright install chromium
# write a node script that imports `playwright`, see below
```

Key patterns the existing screenshot runner uses (`/tmp/screenshot-script/screenshot.mjs`, regeneratable from this skeleton):

```js
import { chromium } from 'playwright';
const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  colorScheme: 'dark', // also sets prefers-color-scheme
  deviceScaleFactor: 2, // retina output
});
await ctx.addInitScript((t) => {
  // BaseLayout reads this before first paint, so injecting before
  // navigation avoids a flash of the wrong theme.
  try {
    localStorage.setItem('theme', t);
  } catch {}
}, 'dark');

const page = await ctx.newPage();
await page.goto('http://localhost:4321/', { waitUntil: 'networkidle' });
await page.waitForFunction(() => document.fonts.ready.then(() => true));
// freeze the blinking cursor so screenshots don't catch mid-blink
await page.addStyleTag({ content: '.prompt .cursor { animation: none !important; opacity: 1; }' });
await page.screenshot({ path: 'out.png' });
```

Run against `pnpm run preview` (production-style serve from `dist/`), not `pnpm run dev` — the dev server injects an Astro toolbar.

Output PNGs go to `public/images/<slug>/` (LFS picks them up automatically; verify with `git lfs ls-files`).

## CI rules that are off (and why)

`.htmlvalidate.json`:

- `no-inline-style` is permanently disabled. Shiki's dual-theme code blocks emit per-token inline styles (`style="color:#abc;--shiki-dark:#def"`) to drive the dark-mode override; there is no realistic fix. Do not enable.
- `valid-id` runs in `{ relaxed: true }` mode. The default rejects HTML4-style IDs starting with a digit; HTML5 allows them, and our slug auto-IDs come from headings like `"## 1. Set static IPs"`. Relaxed mode forbids only whitespace.
- `long-title` is set to `{ maxlength: 90 }`. Default 70 is too tight after the `" | AJ's Blog"` suffix.

Everything else in `html-validate:recommended` is enforced. Don't disable rules to make a job pass — fix the underlying content/markup.

## Common pitfalls

- **Don't commit anything in `mockups/`.** It is `.gitignored`.
- **Drafts are excluded from the build.** A post with `draft: true` will not appear in any list page, will not get its own `/posts/<slug>/` route, and lychee will not see its links. Worth knowing when debugging "why isn't my post showing up."
- **Don't add framework dependencies.** No React, no Vue, no Svelte islands, no client-side router. Astro with content collections + nginx is the whole stack.
- **Don't bypass CI for "just this one file" content edits.** Run the local CI parity suite before pushing — every check failure on `main` has historically been a real bug in the post being added.
- **Don't add CDN-hosted fonts.** Use `@fontsource/<font>` packages so URLs are stable and assets are local.
- **Don't touch the LFS-tracked files via shell redirection** (`curl -o`, `cp`, etc.) without immediately verifying the result with `git lfs ls-files` after staging.

## Quick reference: file-to-purpose

| When the task is…                  | Look here first                                                       |
| ---------------------------------- | --------------------------------------------------------------------- |
| Adding a post                      | `src/content/blog/` (frontmatter contract in `src/content.config.ts`) |
| Changing the chrome / nav / footer | `src/layouts/BaseLayout.astro`                                        |
| Changing the post page layout      | `src/layouts/PostLayout.astro`                                        |
| Adding a new visual primitive      | `src/styles/patterns.css`                                             |
| Editing tokens / palette           | `src/styles/global.css`                                               |
| Editing the typewriter messages    | `src/components/Prompt.astro` (top of file)                           |
| Editing the CI pipeline            | `.gitlab-ci.yml`                                                      |
| Reading the design contract        | `mockups/REFACTOR.md` (local-only)                                    |
