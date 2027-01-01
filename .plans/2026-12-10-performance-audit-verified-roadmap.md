# Performance: the verified "x20" audit and a staged roadmap

Date: 2026-12-10 · audit base: `master @ 94125dd63` · status: working plan,
updated as stages land.

Source: an external report, "IPTVnator x20" (21 ideas). Every claim was
checked against the code and the contracts, and the key micro-benchmarks were
reproduced. This document records what is taken from the report, what is not,
in which order, and with which metrics.

## 0. Ownership and state (2026-12-13)

The audit below was made on `94125dd63`. #2477 (`08b032d93`) was merged
afterwards, and a second session ("the M3U thread") finished the M3U document
line; all of it is in `master @ 089eb2f3a`:

| Stage | State | Owner |
| --- | --- | --- |
| 0. Hygiene | Done: #2489, #2490; one item stale, one moved to its own thread (see stage 0) | closed |
| 1. M3U document reads for the dashboard | Launch path closed by a re-measurement (see stage 1); the favorite-click path is done in #2510 | closed |
| 2a. Document outside the `playlists` row | Done: #2477 (`playlist_payloads`, WAL 50 MB to 4 KB, kill switch `IPTVNATOR_DISABLE_PLAYLIST_PAYLOAD_TABLE`) | closed |
| 2b. M3U search | Done: #2512 (index next to the documents) on top of #2511 (metadata writes without the channels); full normalization stays a maintainer decision | closed |
| 3. J2: opening a cached Xtream source | 3b done (#2557); 3a in review on branch `claude/xtream-cached-before-account-check`; 3c is the measured next bottleneck and waits for #2567 (see stage 3) | audit thread |
| 4, 5, 6, 7 | Not started | separate tasks from this plan |

#2510, #2511 and #2512 are merged and the M3U thread has no open branches.
All further stages run from this plan.

Already in the audit base and accounted for in the verification: #2454 and
#2476 (compact favorites and history), #2468 (programme FTS index dropped,
60 s `busy_timeout`), #2470 and #2471 ("now playing" on a read-only worker and
only for rendered rows), #2473 (Xtream import field projection), #2444, #2449.

Rules:

- No files are reserved for another thread any more.
- Before any stage from this plan: rebase on current `master` and re-measure.
  Several numbers quoted by the report were already stale.

## 1. Verdict

- The report's facts mostly hold: of about 40 checked sub-claims none is
  false, about a third are partly true (imprecise numbers, existing
  mitigations).
- Its gains are overstated. "Eight zones at 20x or more" are micro-benchmarks
  of single operations, not journey times. Three zones are really 10x or more
  for a user: M3U favorite and history writes, M3U global search, and the
  dashboard rails on a large library. J2 is probably 3-10x, the rest 1.2-3x or
  hygiene.
- The report's "simulator" numbers are hard-coded constants, not a model.
  Ignore them.
- A good part of the "findings" was already recorded in the repository as
  known candidates or decisions (the document in the `playlists` row, the 19
  document reads on the dashboard, the 300 ms debounce, `transition: width`,
  the 30 s timers).
- The report missed the main point: split-payload, m3u-fts5 and
  dashboard-n-plus-1 share one cause (the M3U catalog is a JSON blob in the
  `playlists` row). That is one thread, not three.

## 2. Reproduced measurements

Node 24.22.1, `better-sqlite3` from `node_modules`, Apple Silicon, synthetic
data, medians. These are micro-benchmarks, not journeys; the script lived in a
session scratch directory and is not in the repository.

| Measurement | Report | Reproduced | Comment |
| --- | --- | --- | --- |
| `UPDATE favorites`, document in the same row, 50k (18.6 MB) | 2.39 ms, 1,085 KB WAL | 37.5 ms, 18.76 MB WAL | The report understated it: the whole document goes to the WAL |
| Same, 100k (37.3 MB) | 50 MB WAL (from the docs) | 64.9 ms, 37.58 MB WAL | Same order as the docs |
| `UPDATE favorites`, document in its own table | 0.023 ms, 4 KB | 0.043-0.045 ms, 4,152 B | About 800-1500x in time, about 9000x in WAL |
| M3U search 50k: `LIKE` + `JSON.parse` | 30.7 ms | 44.3 ms | Per playlist; grows linearly |
| M3U search 50k: FTS5 trigram, `LIMIT 101` | 0.19 ms | 0.16 ms | About 280x; table and index build for 50k: 70 ms |
| `SELECT *` vs `SELECT id` on a row with 18.6 MB | - | 4.39 ms vs 0.001 ms | The price of any unprojected read |
| `structuredClone` x3: 50k rows vs 25 | 72 to 0.078 ms | 87 to 0.04 ms | True, but 87 ms is a small share of J2 |
| XMLTV dates, 200k: regex + `parseISO` vs charCode | 221 to 6.6 ms (33.7x) | 160 to 8.5 ms (19x) | Share of a full EPG import not measured |
| `iptv-playlist-parser`, 50k (10.4 MB) | 53.9 ms | 51.0 ms | Not a bottleneck |

Not reproduced: Xtream bulk insert, `initDatabase()`, all journey numbers
(taken from `performance-journeys.md`, where they are measured).

## 3. Where the report is wrong or incomplete

| Report item | Correction |
| --- | --- |
| split-payload "2-4 days" | A migration over historical schemas, `ensurePlaylistsPayloadLast`, backup, sync and PWA paths. Done in #2477 with its own decisions. |
| ensure-playlist-select "10-100x per heartbeat" | Called only for Xtream and Stalker, whose document is small or NULL; one write per 15 s. Cosmetic. |
| wal-read-worker "reuse the existing pattern" | The EPG read worker has no read-your-own-writes mechanism; a general one would have to invent it. The 60 s `busy_timeout` is deliberate. Imports already yield between batches. |
| dashboard-n-plus-1 "34 sequential position calls" | Positions go through `Promise.all`. The cost was 19 sequential `dbGetAppPlaylist` calls with a full document, with favorites and positions queued behind them. |
| desktop-virtualization "the grid renders everything" | Desktop is already windowed at 50 plus 50 per scroll step. The DOM grows only on deep scrolling. |
| j4-search-debounce | 300 ms is a documented decision ("One debounce"): below the gap between keys, a word queries once per letter. Maintainer decision only. |
| j1 `clearStorageData` | Required by `pwa-self-hosted.md` (a stale service worker after an update). Only a once-per-version variant, and only with sign-off. |
| j1 "6 IPC to 1" | #1716 showed that cutting the call count does not move wall-clock. |
| message-port-ipc | The worker is a `worker_threads` worker; its port cannot be handed to a renderer. It needs a move to `utilityProcess`, a different architecture. |
| stalker "Agent without keepAlive because of pinned IP" | The reason is the connectivity guard's `onConnect` observer, which must not sit on a shared agent. Keep-alive is possible but needs the observer redesigned. |
| xtream "commit every 100 rows" | 100 rows per statement, 5,000 per transaction. What remains is the live FTS trigger and redundant indexes. |
| m3u-scanner | `item.raw` is load-bearing: KODIPROP DRM reads it and the search prefilter matches on it. 51 ms per 50k does not justify replacing the parser. |
| idle-timers "MPV frame pump at 60 Hz while paused" | An opt-in experiment; with no new frame it returns after one check. Not a priority. |
| pragma-user-version | The report itself admits 0.3 ms. Migrations also self-heal from the actual schema, so a gate is risky. Do not do it. |
| initial-bundle "skeleton loader, about 10 KB" | Measured: 398 bytes (see stage 0). |
| dashboard-width-thrash | Stale: the rail bar no longer follows the 30 s live tick (see stage 0). |

## 4. Rules for every thread

From `AGENTS.md` and
`performance-journeys.md#working-a-performance-thread`:

- One thread is one journey and one counter, both named in the PR.
- Reproduce with the matching benchmark first, then change code. Put the
  before/after table in the PR description.
- Deterministic counters are the guardrail, wall-clock is evidence. Never
  change a probe or a journey to make a number pass.
- A user-visible change goes behind a kill switch, removed within two
  releases.
- UX trade-offs and ratchet tolerances are maintainer decisions: show and ask.
- Migrations: tests on real historical SQLite schemas, data preserved, safe on
  repeated startup.
- When a counter stops moving, say so and propose the next bottleneck.

## 5. Stages

Ordered by user-visible effect over risk. Each stage is its own task with its
own PR or series of PRs.

### Stage 0. Hygiene (done, 2026-12-11)

After checking current `master`, two of the four items remain:

1. **Done in #2489**: removes
   `NgxSkeletonLoaderModule` from `apps/web/src/app/app.config.ts` and the
   `ngx-skeleton-loader` dependency (no template uses it). Counter:
   `renderer.initialBytes`, locally 1,173,537 to 1,173,139 (-398 bytes): the
   component was already tree-shaken, only the `forRoot` configuration was
   left. The report's "about 10 KB" did not hold; this removes a dead
   dependency, it is not an optimization. The baseline is not touched.
2. **Dropped as stale**: the rail card progress bar
   (`dashboard-rail.component.scss`, `transition: width`). The idle audit
   entry was written when the bar showed live progress and changed every
   30 s. Today `watchProgress` is written only from a VOD playback position
   (`workspace-dashboard-rails.component.ts:495`); live progress lives in the
   hero, which already uses `transform`. The transition runs only when a
   playback position changes, and no counter covers it.
3. **Moved to its own thread**: the 30 s EPG clocks. There are about ten, not
   two (`video-player`, the Xtream and Stalker `live-stream-layout`,
   `epg-guide-view-state`, `epg-guide-now-playing`, `epg-panel-timeline`,
   `epg-list-view.effects`, `epg-today`, `channel-list-container`,
   `source-clock`). The right fix is a shared helper modelled on
   `DashboardLiveEpgClock` (stop while `document.hidden`, run only with a
   consumer) and an idle timer counter. Open #2375 touches three of these
   files; do it after that merges.
4. **Done in #2490**: `ensurePlaylistExists()` reads only `id`. No gain is claimed.

### Stage 1. Dashboard rails on a large library (J1 `launch-large`)

**Closed without code (2026-12-10).** The M3U thread re-measured
`launch-large` on `master 869f29435` (same Mac, five iterations, P50/P90;
numbers from its report, not reproduced here; recorded in
`performance-journeys.md`):

| Metric | Measured 2026-10-15 | `869f29435` |
| --- | --- | --- |
| `firstCardToRailsSettledMs` | 1,398 / 1,550 | 161 / 166 |
| `spawnToRailsSettledMs` | 2,369 / 2,580 | 703 / 706 |
| `spawnToFirstCardMs` | 914 / 1,060 | 536 / 546 |
| `playbackPositionsSpanMs` | 478 / 1,210 | 14 / 16 |

The queue of full M3U reads at launch is gone on this profile; a dedicated
worker operation is not needed. Caveat: the profile's largest document is
13 MB (30k channels); it says nothing about 100k sources. Return here with a
profile of that size if launch complaints with 100k+ playlists appear.

Full `getPlaylistById` reads still exist in `dashboard-data.service.ts`,
`unified-favorites-data.service.ts` and `unified-recent-data.service.ts`; they
are gated on a playlist having favorites or recent items.

### Stage 2. The M3U catalog outside the `playlists` row

- 2a. **Done in #2477.** Table `playlist_payloads(playlist_id, payload)`
  removes the document rewrite in the WAL on every `UPDATE playlists`.
- 2b. **Done in #2512, index only**, the variant the maintainer chose. Tables
  `m3u_search_index` and `m3u_search_fts` (FTS5 trigram) are built in the
  worker in the background; the document stays the source of truth. Numbers
  from the M3U thread's report, not reproduced here: the new opt-in journey
  `search-large` (192k M3U channels) reads `dbGlobalSearch` 353 to 11 ms.
  Kill switch `IPTVNATOR_DISABLE_M3U_SEARCH_INDEX=1`. Known costs and limits:
  the database grows by about 179 MB per 300k channels; the index is not
  built at startup, so the first search after an update scans the documents
  and starts the build; a query whose only long word is in every row takes
  199 ms on 300k channels; a query without diacritics now matches a name
  that has them.
- 2c. **Done in #2511**: settings, favorite and history writes go through
  `playlist_document_meta` without the channels (100k channels: 446 to
  0.39 ms, 53.8 MB to 463 B each way, as reported). Kill switch
  `IPTVNATOR_DISABLE_COMPACT_M3U_METADATA=1`.
- Not done: a normalized `m3u_channels` table that replaces the blob. It
  remains a candidate and a maintainer decision; `raw`/KODIPROP fields must
  become columns first, and PWA and the self-hosted server keep the column.

### Stage 3. J2: opening a cached Xtream source

Goal: `clickToFirstPageMs`. J2's counters are "guard only" and there is no SQL
counter, so the thread runs on wall-clock; add a counter of rows crossing IPC
before the first page if needed.

- 3a. **In review.** Do not wait for `getAccountInfo` when the source has a
  cache. The catalog initialization starts ahead of the account check and
  reads saved rows at once; clearing an unfinished import and asking the
  provider wait for the answer. An expired or unreachable account sees what
  it saw before (the saved catalog with the offline notice, or the block
  screen when nothing is saved), the notice just arrives with the answer.
  Kill switch `localStorage['xtream-open:cached-first'] = 'off'`. Measured on
  `open-source-large` with the account check held back by 0 / 150 / 400 ms:
  `clickToFirstPageMs` 458 / 569 / 840 ms to 418 / 417 / 405 ms.
- 3b. **Done (#2557).** Load the active section before the first page, the
  other two after. The gate no longer waits; the wait was the serial
  live, movies, series read order in `fetchAllContent`. Measured with the
  opt-in `open-source-large` journey (20,000 items): `clickToFirstPageMs`
  450 to 410 ms, bridge calls before the first page 17 to 14. The landed
  section is movies, 60 % of that catalog, so its own read (about 310 ms)
  is what remains: that is 3c.
- 3c. SQL pagination of the first page (`LIMIT 25`). It touches sorting,
  filters and search in `with-content.feature.ts`, which work on an in-memory
  array today. Measured after 3a and 3b: it is all that is left, about
  410 ms of local read at any portal latency (12,000 movies for 50 cards).
  Wait for the genre bar PR (#2567), which edits the same files.
- Expectation: 3a removes the network round trip (the main share on a real
  portal), 3b about two thirds of the read and clone. Together 3-10x, not 26x.

### Stage 4. Import: Xtream and EPG

Profile a full import first to know the shares; these paths have no journey.

- Xtream: suspend the `content_title_fts_ai` trigger during a bulk insert and
  rebuild the index afterwards; drop the prefix indexes
  `idx_content_category` and `idx_content_type` (migration). Move the import
  orchestration from the renderer to main or the worker, so the catalog does
  not cross IPC three times.
- EPG: a charCode date parser (19x on the parsing itself) only if the profile
  shows a visible share; drop the prefix indexes `idx_epg_programs_channel`
  and `idx_epg_programs_source` after checking `INDEXED BY`. Integer epochs
  and typed staging are deferred: text dates carry legacy formats, and
  file-backed staging bounds memory on purpose.

### Stage 5. J3: playback start

Goal: `clickToPlayingMs`. The ceiling is about 2x, and the local 300 KB
fixture does not show behaviour on a bad network: a manual check on a real
stream is needed.

- `mpegts.createPlayer` with a config: `deferLoadAfterSourceOpen: false`,
  `enableWorker: true`. `enableStashBuffer: false` only behind a kill switch
  and after a check on a jittery network (a known stutter risk).
- hls.js runs without a worker on `file://`: check whether Electron can be
  given a `workerPath`.
- Skip the header-less `setUserAgent` only with "nothing to clear" tracking
  (the call clears the previous override on purpose).
- Reusing the player and the MPV session is a large change outside J3; later
  and separately.

### Stage 6. Stalker

- Fetch series pages in parallel after the first one (the ITV crawl at
  concurrency 4 is the precedent), keeping the no-progress check.
- Page cache from 4 pages to a larger LRU.
- Keep-alive agent: design the `onConnect` observer for a shared agent
  together with the `host-connectivity-guard.md` contract first.
- A SQLite cache for ITV comes last; today it is a documented session cache.

### Stage 7. List virtualization

Measure real counts on a large profile first.

- Category sidebar: virtual scroll; keep J2's end condition (a visible
  `.category-item`).
- EPG row: cull blocks horizontally and use one delegated tooltip instead of
  a `MatTooltip` per block.
- Desktop grid: recycle only if a deep-scroll measurement shows a problem;
  enabling `createGridWindow` is a visible change and needs a kill switch.

## 6. Not doing (or only by a separate decision)

- A `PRAGMA user_version` gate, a prepared-statement cache, replacing the M3U
  parser, a MessagePort to the worker, collapsing startup IPC, the MPV frame
  pump.
- A general read-only worker: revisit after stage 2. With full document reads
  gone, the queue blocking most likely goes with them.
- Search debounce, `clearStorageData`, per-theme stylesheet loading, the zoom
  `sendSync` (it has an ordering trap on Linux and Windows): only if the
  maintainer wants to reopen the decision.

## 7. Questions for the maintainer before each stage

1. Stage 3a: answered by the existing behavior. An expired or unreachable
   account already opens its saved catalog with a notice, so reading it
   before the answer changes only when the notice appears.
2. Stage 5: is `enableStashBuffer: false` worth checking on real streams, or
   only the safe options?
