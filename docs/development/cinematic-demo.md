# Cinematic release demo

The preset shows the real Electron UI with fictional movies, series, cast,
channels and artwork. Three Home views show watch activity, live programming
and discovery. A movie opened from Favorites and a series with its first
season expanded complete the set. Each view supports dark and light themes.

## Run and explore

Use the repository Node and pnpm versions, then build the capture runtime:

```bash
pnpm install --frozen-lockfile
pnpm run check:local -- pnpm nx run electron-backend:build-e2e
pnpm demo:cinematic

# Alternate dashboard: Continue Watching, then live channels with current EPG
pnpm demo:cinematic:live
```

The launcher starts or verifies the local Xtream mock on port 3211, creates
a disposable Electron profile, imports the `marketing:marketing` catalog
and opens Home. The standard screenshot profile and this preset both seed
16 in-progress movies and episodes, two finished movies and 16 favorites.
The live variant adds 12 favorite channels and recent live activity with
current programs and local SVG logos. Close the window, press Enter in the
terminal or use Ctrl+C to remove the temporary profile.

### Explore the sources directly

Start `pnpm nx run xtream-mock-server:serve` for the first two sources or
`pnpm nx run stalker-mock-server:serve` for the third. In a development app
each source can also be imported independently.

| Source | Local configuration |
| --- | --- |
| Xtream | Host `http://localhost:3211`, user and password `marketing` |
| M3U | `http://localhost:3211/demo/channels.m3u8` with XMLTV at `/demo/guide.xml` or `/demo/guide.xml.gz` |
| Stalker | `http://localhost:3210/portal.php`, synthetic MAC `00:1A:79:00:00:07` |

Both portals share 53 movies and 12 series with three six-episode seasons
each. All three sources share 72 channels in eight groups. Stalker also has
32 radio stations. The M3U file at `/demo/manual.m3u8` intentionally has
unmatched guide IDs for the manual EPG mapping walkthrough. The URL above
includes matching IDs and plays a rolling local HLS stream on each channel.
Each of the 104 stations has a distinct SVG mark. Each TV schedule draws
from eleven titles with morning, daytime, evening and overnight blocks.
The guide reuses catalog descriptions for 24 scheduled movies and series.
XMLTV carries their local poster URLs as programme icons. The TV app reads
guides through Xtream or Stalker. Use the desktop player to test the M3U
XMLTV link and guide-only logos.

Importing a source supplies the catalog. Only a disposable demonstration
profile preloads history and the offline metadata cache. Normal accounts,
enrichment settings and stored favorites remain unchanged.

## Diagnostic sources

Start the same local servers as above. Add one of the following sources
to explore intentional errors without changing the catalog used for captures.

| Source | Local configuration |
| --- | --- |
| M3U | `http://localhost:3211/demo/edge.m3u8` declares `/demo/edge.xml` |
| Xtream | Host `http://localhost:3211`, user and password `edge` |
| Stalker | `http://localhost:3210/portal.php`, synthetic MAC `00:1A:79:00:00:17` |

The four Live TV groups use the same order and IDs across all sources.
For a direct probe on either server, open `/demo/live/<id>.<extension>`.
The Xtream mock advertises DASH and Matroska in `direct_source` for clients
that support it on live channels. IPTVnator builds its Xtream live URLs
using HLS or TS. Use M3U or Stalker to play the DASH and Matroska cases
directly in the app.

| Group | IDs in order | Expected behavior |
| --- | --- | --- |
| Logo availability | 53000–53003 | Healthy image, empty URL, HTTP 404, malformed SVG with HTTP 200 |
| Logo shapes | 53004–53007 | Wide and tall marks, white and black marks on transparent backgrounds |
| Programme guide | 53008 | Long titles, DASH (`.mpd`) with VP9 and Opus |
| Programme guide | 53009 | Icon supplied only by XMLTV, sparse listings, Matroska (`.mkv`) with two Vorbis tracks and SubRip text |
| Programme guide | 53010 | Empty guide, HLS with 160×90 and 320×180 renditions |
| Programme guide | 53011 | Future listings only at profile creation |
| Playback | 53012 | HLS returns 403. Xtream Auto can recover using the playable TS URL. |
| Playback | 53013 | Both HLS and TS return 403 |
| Playback | 53014 | Response headers arrive, then the body stalls for 30 seconds or until cancellation |
| Playback | 53015 | Invalid bytes labelled as MP4 |

Both portals also include one movie (63000) with a title and Play action
but no artwork, synopsis or credits. Its local MP4 supports byte ranges.

### Local media

The eight numbered test cards have animated markers and quiet test tones.
HLS reuses 12-second H.264/AAC clips with explicit discontinuities and a
sliding four-segment window. A direct TS URL returns one clip. The sample
files ship in `libs/shared/marketing-fixtures/media/`. Both servers run
without an encoder. To rebuild the media, use FFmpeg with libx264,
libvpx, libvorbis and libopus and run the following from the workspace root.

```sh
pnpm run check:local -- node apps/xtream-mock-server/src/generate-marketing-media.mjs
```

## Capture

```bash
pnpm release:screenshots --cinematic --release v0-25
pnpm release:screenshots --cinematic --release v0-25 --only dashboard --theme dark
pnpm release:screenshots --cinematic --release v0-25 --only dashboard-live-channels
pnpm release:screenshots --cinematic --release v0-25 --only dashboard-discovery
```

The preset reads `tools/release/screenshots.cinematic.manifest.json`, uses a
1600×1100 viewport (1600×1200 for discovery), pauses the hero carousel and
selects its slide by accessible name. It expands detail synopses through
the More button and waits for fonts, image decoding and transitions before
saving PNGs. After import the preset selects the Xtream movie category so
the first movie detail view can match similar titles. The capture waits
for eight posters in the Similar row.
Outputs are in `apps/website/public/blog/v0-25/screenshots/`:

- `dashboard-{dark,light}.png`
- `dashboard-live-channels-{dark,light}.png`
- `dashboard-discovery-{dark,light}.png`
- `xtream-vod-details-{dark,light}.png`
- `xtream-series-season-open-{dark,light}.png`

Cinematic captures overlay those five pairs, preserving other release
screenshots. If producing the full release set, run the standard capture
first, then the cinematic preset. The standard manifest remains unchanged.

The live shot additionally waits for decoded channel icons and current EPG on
the visible cards. Its frame guard requires at least four distinct channels,
their names, programme titles, time labels and active progress bars, fully
visible below Continue Watching.

## Offline metadata and isolation

The preset reads the verified local mock and fills the isolated SQLite
metadata cache with movie, series, season, match and discovery records.
The [fictional metadata API](../architecture/xtream-mock-server.md#fictional-tmdb-api)
derives search results, credits, age ratings, recommendations and weekly
trends from the catalog. The discovery capture exercises Recently Added,
Recommended for You and weekly trends. Dashboard checks require at least
12 distinct titles per expected row and decoded posters on visible cards.
The capture also checks poster areas in the actual PNG, including the
Similar row. If a lazy image is still blank after decoding, the tool retries
the frame twice before failing the run.

Standard captures keep enrichment disabled and the key empty. Only the
explicit cinematic preset accepts the fixed invalid key
`iptvnator-synthetic-offline-fixture`. The client uses local artwork for
the hero and details. Synthetic discovery poster paths resolve to the
same loopback assets. The renderer and process network gates still
reject external requests. No TMDB account, remote data or artwork is used.

The interactive preview retains the network gates but publishes no frames;
closing its window or process skips final request collection and proceeds to
profile cleanup. The main-window close event is observed separately because
macOS can keep Electron running after its last window closes.

## Artwork and prompts

The mock owns the artwork CLI in `apps/xtream-mock-server/src/generate-marketing-artwork.ts`.
Its `apps/xtream-mock-server/public/marketing/manifest.json` records
the prompts, provenance, sizes and review state of all 132 WebP files.
Each title has an original 1024×1536 poster and a separate text-free
1600×900 landscape. The first two episodes of Skyline Sentinels have
individual stills. All other episodes use their own series backdrop.
The original images were generated with the built-in image tool. The
disposable profile and screenshot workflow read only local files.

```bash
pnpm release:artwork:dry-run
pnpm release:artwork:validate
pnpm nx run release-tools:test-cinematic
pnpm nx test xtream-mock-server
pnpm nx test shared-marketing-fixtures
```

The dry run and validation leave the manifest unchanged. When adding a
title, run `pnpm release:artwork:manifest` to retain existing prompts and
create drafts for new files. Review each portrait and landscape together.
Check lettering at thumbnail size, visual continuity and space for the hero
copy. Record the final prompt, tool, dimensions and byte count in the manifest
and mark reviewed images `generated-and-visually-reviewed`.

The optional `pnpm release:artwork:generate` command requires an
`OPENAI_API_KEY` and uses the Image API for missing files. It writes
`pending-human-review` for newly generated assets. The `--force` option
overwrites existing work. No API key is needed for offline checks.

## Theme comparison preview

Create an additional image for a README or release preview from the two
committed dashboard captures:

```bash
pnpm release:preview:themes

# Optional straight 50/50 cut instead of the default diagonal
pnpm release:preview:themes --split vertical

# Use another release or the dashboard without the live-channel row
pnpm release:preview:themes --release v0-25 --shot dashboard
```

The default is `dashboard-live-channels`, with light on the left and dark on
the right. Its diagonal crosses 40% of the width at the top and 60% at the
bottom, giving each theme half the area. It keeps the source dimensions and
original pixels on each side, with antialiasing only at the seam. There are no
extra labels, frames or changes to the interface. This is a comparison
composite of two real captures, rather than a separately captured app state.

The local Sharp script needs neither Electron nor an image-generation API.
It rejects different source dimensions instead of stretching a screenshot.
If either theme is missing, capture both first using the command in its error.
The original screenshots and README are preserved.

Outputs are separate from captures, under
`apps/website/public/blog/v0-25/previews/`:

- `dashboard-live-channels-themes-diagonal.png` — lossless full-size preview
- `dashboard-live-channels-themes-diagonal.webp` — lossless smaller web copy
- `dashboard-live-channels-themes-diagonal.json` — source and output SHA-256
  hashes, dimensions and split geometry

Re-run the command after refreshing its two source screenshots. The manifest
records which exact source bytes were used. The composition and CLI checks run
with `pnpm nx test release-tools`.
