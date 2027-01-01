# IPTVnator Website

The website is an Astro static site deployed to GitHub Pages at `https://4gray.github.io/iptvnator/`.

## Homepage and README screenshots

The homepage and screenshot gallery share `public/screenshots/dashboard-themes.webp`,
a static diagonal light/dark dashboard cover. Keep the full 1600×1100 frame.
On the homepage it belongs to the Download channel of the hero.

The homepage works like a TV. `src/lib/channels.ts` lists its seven channels
(name, ident colour, headline, screenshot); the hero's rail tunes the big screen
to a channel and the sections below carry the same number and colour. Without
JavaScript the rail is a list of links to those sections. The showcase further
down has seven screens of its own, including separate movie and series details.
Switching either one plays a 250 ms burst of static (`src/lib/static-noise.ts`),
which `prefers-reduced-motion` turns off.

Every screenshot on these pages shows fictional demo data. Do not bring back
`screenshot-player.webp` or `multi-epg-view.webp`: they were captured from real
playlists and are kept only for the pages that still reference them.
The root README links to the full [screenshot gallery](../../docs/screenshots.md).

Generate the current marketing WebP copies with the
[cinematic preset and theme preview](../../docs/development/cinematic-demo.md).
Use a temporary release slug for both commands to preserve older articles.

| Marketing asset in `public/screenshots/` | Source under `public/blog/<temporary-slug>/` |
| --- | --- |
| `dashboard-themes.webp` | `previews/dashboard-live-channels-themes-diagonal.png` |
| `dashboard-cinematic.webp` | `screenshots/dashboard-live-channels-dark.png` |
| `dashboard-light-cinematic.webp` | `screenshots/dashboard-live-channels-light.png` |
| `movie-details-cinematic.webp` | `screenshots/xtream-vod-details-dark.png` |
| `series-details-cinematic.webp` | `screenshots/xtream-series-season-open-dark.png` |

For `tv-home-cinematic.webp`, scale the [TV presentation capture](../../docs/development/tv-development.md#synthetic-screenshots)
`cinema-home.png` to 1600×900. Capture `downloads-queue.webp` with the
download manager open in a disposable profile at 1600×900. Use the same
synthetic catalog for the completed movie and the queued episodes.
For `favorites-cinematic.webp`, open the Movies tab in Favorites with
the cinematic profile and the light theme at 1600×1000.

Three more come from other posts, scaled to 1600 px wide where they were larger:

| Marketing asset in `public/screenshots/` | Source under `public/blog/` |
| --- | --- |
| `programme-guide.webp` | `v0-26/screenshots/fullscreen-panel-timeline-dark.webp` |
| `settings-appearance.webp` | `v0-26/screenshots/settings-appearance-accent-dark.webp` |
| `live-channels.webp` | `feature-guides/screenshots/guide-fullscreen-channels-dark.png` |

Encode these copies with `cwebp -q 84 -m 6`, retaining the source dimensions.
Keep the versioned PNGs, preview provenance JSON and older images referenced by
published release articles intact. Capture and preview regeneration is documented
in the [cinematic demo workflow](../../docs/development/cinematic-demo.md).
The application OG image also points to the deployed diagonal cover.

## Heavy hero images

A post's `heroImage` is also its link preview (`og:image`, JSON-LD), so it stays
the original PNG or JPG. When that file is larger than about 500 KB, add two WebP
siblings next to it; cards and the post hero then offer them through `srcset`:

```bash
cwebp -q 84 -m 6 -resize 800 0 announce.png -o announce-800w.webp
cwebp -q 84 -m 6 -resize 1600 0 announce.png -o announce-1600w.webp
```

`src/lib/hero-variants.ts` finds them by name at build time and leaves the
original alone when there are none. A post whose body repeats its hero keeps the
original there, because the page loads that file anyway. Regenerate both files
when the original changes. Do not make copies of old covers that show real
channels or provider content (`epg.png`, `v0-19-xtream-category-grid.png`).

## Blog Comments

Blog posts render Giscus comments from `apps/website/src/components/GiscusComments.astro`.
Giscus stores comments in GitHub Discussions for `4gray/iptvnator` and maps each page to a discussion by `pathname`, including the GitHub Pages base path such as `/iptvnator/blog/why-external-players-help/`.

The embed is **click-to-load**: the configuration sits as `data-*` attributes on a
"Show comments" button and the `giscus.app` script is created only when a reader
presses it, so opening a post requests nothing from giscus.app or github.com.
Keep it that way — pasting the upstream `<script src="https://giscus.app/client.js">`
snippet back into the component would contact both for every reader, and
`tools/testing/website-giscus-comments.test.mjs` fails when that script tag
appears in the delivered HTML.

The embed is wired to the dedicated `Blog comments` discussion category:

- Repository id: `MDEwOlJlcG9zaXRvcnkyMTMxOTQ3Mzg=`
- Category id: `DIC_kwDODLUX8s4C9eBJ`
- Mapping: `pathname`
- Theme: `transparent_dark`

If the category is recreated, query the new category id:

```bash
gh api graphql \
  -f owner=4gray \
  -f name=iptvnator \
  -f query='query($owner:String!, $name:String!) { repository(owner:$owner, name:$name) { discussionCategories(first:25) { nodes { id name slug isAnswerable } } } }'
```

Then update `data-category-id` in `GiscusComments.astro`.

Moderation happens in GitHub Discussions. Maintainers can hide, delete, lock, or move discussions and comments from the repository Discussions UI.

## Fonts And Third-Party Requests

A delivered page must make **no third-party request**. The build is checked
against this: fonts come from the `@fontsource` packages imported in
`src/layouts/BaseLayout.astro` and are emitted as `.woff2` beside the site (never
from a font CDN), the author avatar is `public/author-4gray.jpg` rather than a
`githubusercontent.com` URL, and comments are click-to-load as described above.

Headings use Archivo with its width axis (condensed through `font-stretch` in
`src/styles/global.css`), body text Atkinson Hyperlegible Next. Both are
**variable** packages whose family names end in `Variable`; those exact names
lead the stacks in `tailwind.config.mjs`. IBM Plex Mono is for commands, file
names and times only. Adding a weight or style means adding its `@fontsource` import;
nothing is fetched at runtime.

Before adding any embed (analytics, a video, a widget, a webfont), check what it
loads. Keeping the page free of outside requests is what keeps it fast and keeps
the site from needing a consent banner.

## Download Pages

`/download/` plus `/download/windows/`, `/download/macos/`, `/download/linux/`
and `/download/docker/` (the self-hosted browser version: quick start, variables,
tags, FAQ, with `docker/README.md` as the reference behind it) are landing pages (`apps/website/src/pages/download/`). They exist for
search visibility on "IPTVnator <OS> download" style queries and help users
choose among the GitHub release assets. Each carries OS-specific install steps,
requirements, an FAQ and `SoftwareApplication` / `FAQPage` / `BreadcrumbList`
structured data. Shared pieces live in `src/components/download/` and reuse the
blog components (`StepRail`, `Alert`, `FaqAccordion`, `CopyCommand`).

The download hub also links to the build and installation guides for the
experimental TV apps. The blog links directly to `/download/#tv`. The Android
shell, LG webOS and Samsung Tizen packages have their own installation paths
outside the desktop release resolver.

### Homebrew Channel repositories

After the Astro build, the Pages workflow runs
`node tools/release/webos-repository.mjs` on Ubuntu with authenticated
`gh`, `ar` and `tar`. It adds the [Stable catalog](https://4gray.github.io/iptvnator/webos/repo.json)
and icon to `dist/apps/website/webos/` and the [Nightly catalog](https://4gray.github.io/iptvnator/webos/nightly/repo.json)
and icon to its `nightly/` subdirectory. Each links to its own verified IPK
on GitHub Releases. Offline site builds skip this network step. See the
[release pipeline](../../docs/architecture/release-pipeline.md#nightly-homebrew-channel-repository)
for triggers and retries.

### Latest-release resolution

Direct asset links need the release version, so `src/lib/downloads.ts`
resolves it at build time:

1. `GET https://api.github.com/repos/4gray/iptvnator/releases/latest` (8 s
   timeout). The asset list from the *published* release is authoritative:
   options whose file is missing are dropped, sizes and the publish date come
   from the API. `deploy-website.yml` passes `GITHUB_TOKEN` to the build so
   the call is authenticated.
2. Fallback: the published version pinned in `released-version.json` with
   the asset naming pattern from `electron-builder.json`. Advance this pin
   only after that GitHub release is public and its assets are verified, in
   the follow-up commit that publishes the article. It must stay independent
   of the root `package.json` development/nightly version. Set
   `WEBSITE_SKIP_RELEASE_FETCH=1` to force it for offline or reproducible builds.

Both paths produce the same page structure. Adding an artifact means adding a
`DownloadOption` (matcher + fallback name) in `downloads.ts`; the pages and the
hub pick it up. The homepage `SoftwareApplication` schema reads the same
resolved version.

`pnpm nx test website` builds the site and runs
`tools/testing/website-download-pages.test.mjs`, which checks titles,
canonicals, direct asset links, JSON-LD, cross-links and sitemap entries
without depending on a specific version. Resolver regression tests use the real
Astro build constants and cover offline builds, rate limits and timeouts,
ensuring each platform keeps links to the pinned published release.

Three of the suites drive the built site in a real browser:
`tools/testing/website-screenshot-showcase.test.mjs` (the home page channel
switcher: autoplay, hover/focus pausing, keyboard navigation, deferred frame
sources) and `tools/testing/website-home-sections.test.mjs` (the hero and
download panel following the visitor's OS, the copy buttons) and
`tools/testing/website-on-air.test.mjs` (the hero's channel rail, the page
without JavaScript, the 404 screen, the download hub's OS block, the blog
filter and search, stacked compare tables). They share
`tools/testing/website-browser-support.mjs`, which serves `dist/apps/website`
on a loopback port and launches Chromium from the Playwright download or,
failing that, the system Chrome/Chromium channel. Without any Chromium the
browser half is **skipped locally** (the structural checks still run) and
**fails in CI**, so a green local run only proves the interactions when a
browser was found — run `pnpm exec playwright install chromium` once if the
skip shows up in your output.

## Guides

`/guides/` is the task-based entry point: Getting started, Live TV & EPG,
Player & playback, Your library and Updates. `src/lib/guides.ts` owns the
reading order; titles and descriptions come from the existing blog collection,
and article URLs stay at `/blog/<slug>/`. Add an article's slug to the matching
group when it should appear here. Missing slugs fail the build. Drafts follow
the blog's visibility rule (development mode or `PUBLIC_INCLUDE_DRAFTS=true`),
and preview entries carry a draft label. Updates also links to the latest
published release post. The hub emits CollectionPage and BreadcrumbList data
and is linked from the site header, footer and blog index.

Evergreen how-to posts live in the blog collection next to release notes
(`xtream-codes-setup-guide.mdx`, `stalker-portal-setup-guide.mdx`,
`m3u-playlist-epg-setup-guide.mdx`, `offline-downloads-guide.mdx`,
`alternative-sources-guide.mdx`, `remote-control-guide.mdx` and
`epg-wrong-program-fix.mdx` in
`apps/website/src/content/blog/`). Three conventions set them apart:

- **`ContentDisclaimer`.** Every guide opens with
  `src/components/blog/ContentDisclaimer.astro` right after its intro: the
  `general` variant states that IPTVnator ships no content, the `offline`
  variant (downloads, recordings) adds what the feature is for and that keeping
  a copy is governed by the provider's terms and local law. Reuse it instead of
  rewriting the notice per post, and keep the surrounding prose to "content you
  already stream", never "download from your provider".

- **`faq` frontmatter.** An optional list of `{ q, a }` entries. `BlogPost.astro`
  renders it as an accordion after the body and emits a `FAQPage` JSON-LD block
  next to the `BlogPosting` one, so the answers can surface as rich results.
- **Screenshots from the capture script.** Guide frames are captured by
  `pnpm release:screenshots --group guides` into
  `apps/website/public/blog/guides/screenshots/<slug>-<theme>.png`; the shots are
  declared in `tools/release/screenshots.manifest.json` with `"group": "guides"`
  and never appear in a release run.
  The download-manager shots need real transfers, so the Xtream mock's
  `marketing` scenario serves movies and episodes from generated local bytes
  (`downloadStreamFixture: 'local-media'`) instead of redirecting to the public
  HLS stub, and the capture stubs Electron's folder dialog so "Change Folder"
  authorizes a folder inside the isolated data dir rather than the real OS
  Downloads folder (`installDownloadFolderDialogStub` in
  `tools/release/capture-app-driver.ts`).
  The alternative-sources shots seed a second Xtream source from the mock's
  `marketing2` scenario (identical catalog, "Fictional Xtream Backup"), which is
  what makes the Sources chip appear; like the Stalker portal it is added only
  for shots that walk into it, because it adds a card to the dashboard.
  The remote-control phone view is a `browser` shot: the manifest entry names
  a loopback URL and a mobile viewport, and the capture frames it in a separate
  Chromium page instead of the Electron window, behind the same network and
  content guards (`captureBrowserShot` in
  `tools/release/capture-release-screenshots.ts`). Its setup selects a live
  channel and saves the remote-control setting, so the app's own server answers
  on port 8765 for the duration of the run.
  The EPG-mapping shots import the mock's XMLTV guide (`/demo/guide.xml`,
  channel ids that match no playlist `tvg-id` on purpose) into the isolated
  database through the settings, then right-click a channel of the M3U
  fixture and search the dialog.
  The 0.23/0.24 feature articles use the separate `feature-guides` capture
  group (`pnpm release:screenshots --group feature-guides --theme dark`).
  Playback shots decode the generated local slate documented in
  `tools/release/fixtures/README.md`; settings and library shots use the same
  isolated demo profile. The multi-channel EPG image is the original image
  attached to the v0.24.0 GitHub release, explicitly selected by the maintainer;
  its provenance is recorded alongside the assets. It is not a mock capture.

The server guide's two dark screenshots were refreshed from the running web
app on 2026-10-31: Server setup and the local-source import preview. The capture
used an isolated Chromium profile, intercepted server discovery/source responses
and two synthetic local sources (Holiday cabin list and Living room TV); no
provider credentials or user data were used.

`tools/testing/website-guides.test.mjs` (part of `pnpm nx test website`) checks
each guide for the FAQPage schema, a link to the download hub and the presence
of every referenced screenshot in the build output. It also checks the task hub's
grouping, draft visibility, article links, structured data and navigation at
phone, tablet and desktop widths. Run the hub checks against a build made with
`PUBLIC_INCLUDE_DRAFTS=true` using the same environment flag to verify previews.

## Blog Index

`/blog/` is a programme guide (`src/components/ProgrammeGuide.astro`): one lane
per topic, one block per post at its publication date, a red line at today. Below
1024px the same markup is a list per lane. `src/lib/programme.ts` assigns a post
to a lane from its tags; a post whose tags name the technology rather than the
topic gets an entry in `LANE_BY_POST`. The filter is CSS only; search matches
titles, descriptions and tags in the browser.

Posts with four or more `##` sections get an "On this page" schedule
automatically (`src/components/blog/PostSchedule.astro`, timing in
`src/lib/reading-schedule.ts`): each section carries the clock time the reader
gets to it, the current one fills up to a red line, and the post ends at a time
that follows the reader's pace. The total is the word count at 220 words per
minute. On narrow screens it is a bar under the site header; without JavaScript
a plain table of contents.

## Blog Tags

Blog tags are a closed vocabulary in `apps/website/src/lib/blog-tags.ts`
(`release`, `guide`, `troubleshooting`, `playback`, `m3u`, `xtream-codes`,
`stalker-portal`, `epg`, `macos`, `security`). The content collection schema
only accepts those slugs, so a typo in a post's `tags:` fails the build. Every
tag with at least one published post gets a hub page at `/blog/tag/<tag>/`
(`src/pages/blog/tag/[tag].astro`, `CollectionPage` + `BreadcrumbList` JSON-LD),
the blog index and the hubs show a topic rail with post counts
(`BlogTagRail.astro`), and every chip on a card or a post header links to its
hub (`BlogTagChip.astro`). The cards are `<article>` elements with the title
link stretched over the whole card, because a card that is one big `<a>` cannot
hold chip links.

Add a tag only when it will hold more than one post for good: each tag is an
indexable page, and a hub with a single post is a thin page. Add the slug to the
registry with a label and a one-sentence description; nothing else needs to
change. `tools/testing/website-blog-tags.test.mjs` checks the rail, every hub,
the chip targets, the sitemap and the absence of nested anchors.

## Feature Pages

`/features/` plus one page per feature (`m3u-player`, `xtream-codes-player`,
`stalker-portal-player`, `epg`, `remote-control`) live in
`apps/website/src/pages/features/`. They target "<feature> player" style
searches, reuse the download-page sections, and each carries
`SoftwareApplication` (with `featureList`) / `FAQPage` / `BreadcrumbList`
structured data. The registry in `src/lib/features.ts` drives the hub, the
per-page switcher, the homepage feature cards and
`tools/testing/website-feature-pages.test.mjs`; adding a page means adding one
registry entry and one `.astro` file. Screenshots come only from the
mock-backed guide and release captures, never from the older homepage
screenshots that show real channel names.

## Comparison Pages

`/compare/` plus one page per decision the app asks users to make
(`m3u-vs-xtream-vs-stalker`, `playback-engines`, `desktop-vs-browser`,
`iptvnator-vs-vlc`, `iptvnator-vs-kodi`, `computer-vs-tv-box`) live in
`apps/website/src/pages/compare/`; the registry is
`src/lib/comparisons.ts`. Most of them compare IPTVnator's own options against
each other, so every claim is checkable against this repository.

Each page opens with a one-paragraph verdict (`CompareHero`), carries at least
one `ComparisonTable` (cells are `true`, `false` or a qualifying string) and
emits `WebPage` / `FAQPage` / `BreadcrumbList` JSON-LD from
`src/lib/comparison-schema.ts` — deliberately not `SoftwareApplication`, since
these pages are guidance rather than a product listing, and
`tools/testing/website-compare-pages.test.mjs` asserts that.

### Pages that name other software

Naming another project is a product decision the maintainer makes, not a
technical one. Where it has been made, the page follows stricter rules, and
`website-compare-pages.test.mjs` enforces the first two through its
`NAMES_THIRD_PARTY_SOFTWARE` set:

- a dated `ThirdPartyNote` (`src/components/compare/ThirdPartyNote.astro`)
  stating that the other project is independent and endorses nothing,
- claims carrying the month they were checked, because another project can add
  a feature the day after the page is written,
- only stable, publicly documented platform and feature facts — never a claim
  that something is missing unless it was actually checked,
- no third-party logos, brand styling, download links or affiliate links.

Prefer describing what IPTVnator does and letting the difference speak. The
comparison that works best is the one where the other project is a partner
rather than a rival: `iptvnator-vs-vlc` ends on the external-player
integration, because that is the honest answer.
