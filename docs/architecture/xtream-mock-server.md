# Xtream Mock Server — Architecture

## Purpose

`apps/xtream-mock-server` is a self-contained Express server that emulates the
Xtream Codes API protocol. It is used for:

- **Local development** — run a full portal without a real Xtream subscription
- **E2E testing** — Playwright uses it for both web and Electron workflows
- **Performance investigation** — a locked-down loopback control plane
  prepares and identifies a fixed synthetic 100k catalog before capture

---

## Data Pipeline

```
credentials (username + password)
        │
        ▼
credentialsToSeed(u, p)   ←── deterministic polynomial hash
        │
        ▼
faker.seed(seed)           ←── all faker calls use same seed per credentials
        │
        ├── performance:performance?
        │          └── index-derived generator (no Faker/runtime clock)
        │
        ▼
  generateCategories()     ←── live / vod / series categories
        │
  generateLiveStreams()     ←── live TV stream list
  scenario EPG fixture?     ←── optional deterministic per-stream EPG override
  generateVodStreams()      ←── VOD movie list
  generateSeriesItems()     ←── series list
  generateSeriesInfo()      ←── nested seasons + episodes (pre-populated)
        │
        ▼
  PortalData (cached)       ←── Map<"username:password", PortalData>
```

Re-requesting with the same credentials returns the exact same data until
`POST /reset` clears all caches.

---

## File Structure

```
apps/xtream-mock-server/
├── project.json                  ← Nx serve, watch, lint, and test targets
├── public/
│   └── marketing/                ← committed fictional release artwork in WebP format
├── tsconfig.json
└── src/
    ├── main.ts                   ← env validation, HTTP lifecycle, safe logging
    └── app/
        ├── server.ts             ← side-effect-free Express app factory/routes
        ├── server-lifecycle.ts   ← bounded, idempotent HTTP shutdown
        ├── scenarios.ts          ← Credential → ScenarioConfig mapping
        ├── data-store.ts         ← Lazy cache, per-credentials generation
        ├── performance-control.ts ← bounded request lifecycle controller
        ├── performance-interception-lifecycle.ts ← reset/shutdown generation
        ├── performance-control-routes.ts ← token-gated control HTTP API
        ├── performance-control-validation.ts ← strict request validation
        ├── performance-control.types.ts ← safe manifest/state contracts
        ├── performance-manifest.ts ← fixed-order catalog hash/counts
        ├── generators/
        │   ├── categories.generator.ts
        │   ├── live.generator.ts   ← Live streams + EPG listings
        │   ├── marketing.generator.ts ← Fictional release screenshot fixture
        │   ├── performance.generator.ts ← local-only deterministic 100k fixture
        │   ├── vod.generator.ts    ← VOD streams + VodDetails
        │   └── series.generator.ts ← Series items + SeriesInfo
        ├── handlers/
        │   ├── get-account-info.handler.ts
        │   ├── get-categories.handler.ts   ← live/vod/series categories
        │   ├── get-full-epg.handler.ts     ← full EPG + legacy typo alias
        │   ├── get-streams.handler.ts      ← live/vod/series stream lists
        │   ├── get-vod-info.handler.ts
        │   ├── get-series-info.handler.ts
        │   └── get-short-epg.handler.ts
        └── routes/
            └── dispatch.ts               ← Action → handler routing
```

---

## API Protocol

### Direct Xtream endpoint

```
GET /player_api.php?action=<action>&username=<u>&password=<p>[&...]
```

Response: raw JSON (no envelope). Matches the real Xtream Codes API format.

### PWA proxy endpoint

IPTVnator's PWA routes Xtream calls through:

```
GET /xtream?url=<serverUrl>&action=<action>&username=<u>&password=<p>
```

Response: `{ payload: <data>, action: <action> }`

This mirrors the backend proxy in `apps/electron-backend` so the same
Angular service code works in both environments.

### Performance control endpoint

The control plane is absent by default. It is mounted only when
`IPTVNATOR_XTREAM_MOCK_CONTROL=1`; startup then requires a non-empty
`IPTVNATOR_XTREAM_MOCK_CONTROL_TOKEN` and a literal loopback `HOST`
(`127.0.0.1` or `::1`). Every `/__control/*` request must carry that exact value
in `x-iptvnator-performance-token`, including `OPTIONS` preflight requests.
Configuration is validated before the HTTP listener opens. Both modes now
default to `127.0.0.1` when `HOST` is unset — the fixture serves fabricated but
unauthenticated content, so it should not be reachable from other hosts by
accident. Set `HOST=0.0.0.0` explicitly to expose it, which is what you need
when driving the mock from a phone, an STB, a container, or another machine.
Control mode additionally *rejects* an explicitly configured non-loopback host. The Nx serve targets do not pin `PORT`, so an explicit shell
value reaches the parser; without one it falls back to `XTREAM_MOCK_PORT` (the
client-side knob Playwright and the specs read, so one variable relocates the
mock and the tests together) and then to `3211`.

Use a dedicated port rather than the normal `3211` E2E server:

```bash
HOST=127.0.0.1 \
PORT=3221 \
IPTVNATOR_XTREAM_MOCK_CONTROL=1 \
IPTVNATOR_XTREAM_MOCK_CONTROL_TOKEN=local-benchmark-token \
pnpm nx run xtream-mock-server:serve
```

The strict control API is:

```text
POST /__control/prepare
POST /__control/reset
POST /__control/barriers
POST /__control/barriers/:id/release
POST /__control/delays
GET  /__control/state
```

`prepare` accepts exactly `{"scenario":"performance-100k"}` and materializes
the fixed `performance:performance` fixture before application capture. It
returns only this manifest:

```json
{
    "epoch": 1,
    "scenario": "performance-100k",
    "seed": 91001,
    "counts": {
        "categories": { "live": 60, "vod": 20, "series": 20, "total": 100 },
        "items": {
            "live": 60000,
            "vod": 20000,
            "series": 20000,
            "total": 100000
        }
    },
    "bytes": 123,
    "catalogSha256": "64-lowercase-hex-characters"
}
```

`bytes` is the UTF-8 byte length and `catalogSha256` is the SHA-256 of one JSON
object whose property order is fixed as:

1. live categories
2. VOD categories
3. series categories
4. live catalog
5. VOD catalog
6. series catalog

Credentials, server origins, response envelopes, and EPG/detail caches are not
part of the hash input.

`reset` accepts exactly `{"mode":"observations"}` or `{"mode":"all"}`.
Observation reset clears active/held rules, per-identity occurrences, and the
ledger while retaining the prepared manifest and epoch. All-state reset also
calls the data-store reset, clears the manifest, and increments the epoch.
Either mode first advances an internal observation generation and detaches all
pre-reset response listeners, so a late `finish` or `close` cannot repopulate
the freshly cleared ledger. Held barrier/delay clients retain the safe `409`
reset response where possible; unmatched active responses are aborted.

Barrier and delay rules have an ID plus the exact match tuple:

```text
(epoch, scenario, transport, canonicalAction, categoryId, occurrence)
```

`transport` is `direct` or `proxy`. Empty actions canonicalize to
`get_account_info`; the dispatcher's legacy `get_simple_date_table` alias is
allowlisted. Occurrences are counted per tuple excluding occurrence, so
parallel requests for different categories cannot consume each other's rule.
Numeric category IDs must use canonical decimal spelling. Signs, whitespace,
leading zeroes, non-decimal notation, unsafe integers, and values outside the
closed scenario ranges are rejected; invalid incoming aliases collapse to the
single `all` observation identity and cannot expand the bounded state map.
Rules are one-shot and match before dispatch or JSON serialization. Barrier
lifecycle is `arrived → blocked → responded|aborted`; delay lifecycle is
`arrived → delayed → responded|aborted`. Real request abort events release held
state; a normally consumed request's `close` event is not treated as an abort.

The state response contains only epoch, the safe manifest, active rules, held
IDs/count, bounded occurrence counts, and bounded lifecycle entries with
monotonic timestamps. It never stores or returns the token, username, password,
raw URL/query, request/response payload, titles, or catalog arrays. Unknown
incoming actions are represented only as `unknown`.

Control JSON is limited to 16 KiB. Bodies reject unknown/missing/wrong-type
fields. Each observation epoch accepts at most 32 rules, and the serialized
ledger retains at most 128 entries. Occurrence state has 512 slots: enough for
the complete closed scenario/action/category/transport identity domain without
eviction or counter restart; an unexpected overflow fails closed. IDs,
scenarios, transports, actions, categories, occurrences, and delays
(`0..5000` ms) use closed validation. Duplicate IDs/matches and already-past
occurrences fail closed.

### Normal-mode test isolation

`POST /reset?username=<u>&password=<p>` evicts only that credential tuple:
portal data (including EPG), VOD details, eagerly/lazily cached series details,
and the account's stream-drop bookkeeping. Both parameters must be non-empty
single strings; incomplete, empty, or repeated identities return `400` without
clearing anything. Cache keys encode credential tuples, so colons and common
prefixes cannot make two accounts share entries. Stream-drop state includes
both credentials and episode ID; a reset detaches pending cut callbacks so
they cannot repopulate the new account state.

Web specs use scoped resets. The PWA source consumers use
`apps/web-e2e/src/pwa-mock.fixture.ts`: each test receives a unique
`pwa-<32 lowercase hex digits>:pass1` account, mapped to the existing
`user1:pass1` scenario and seed. Setup and teardown reset only its resources;
teardown closes the browser context before releasing them. Existing serial
Xtream suites retain their scenario credentials and read-only catalogs, but
scope setup resets to those credentials rather than clearing unrelated
accounts. Browser local/IndexedDB storage remains per context. The separate
server-storage suite keeps its existing per-run backend directory and serial
library lifecycle; this fixture never resets that backend.

`pwa-mock-isolation.e2e.ts` runs two parallel scenarios with deliberately
overlapping session lifetimes and an awaited scoped reset inside each journey.
It verifies the other Stalker session/favorite survives. The mock unit suite
additionally pins all three Xtream cache identities and same-episode stream
refusals across a concurrent reset/read. These deterministic regressions prove
isolation; they do not establish that shared resets caused a past flaky run.

The legacy unauthenticated `POST /reset` remains available in normal mode. It
returns `410` while the control plane is enabled, preventing cache invalidation
that would leave the controller's prepared manifest stale. Performance runs
must use the token-authenticated `/__control/reset`.

Barriers and delays exist for deterministic coordination and smoke tests only.
Formal performance captures must prove that both rule sets are empty and must
never add an artificial delay to the timed application path.

`SIGINT` and `SIGTERM` use one bounded, idempotent shutdown path. The
application hook invalidates active observations, settles barriers and delays,
and clears their timers/listeners before the HTTP listener closes. The shared
HTTP helper then closes idle and active connections, so an unreleased control
rule cannot keep the mock process alive.

### M3U fixture endpoint

```
GET /playlist.m3u
```

Returns a small deterministic four-channel playlist. The self-hosted PWA E2E
suite uses this endpoint to verify M3U URL imports through `apps/web-backend`
and the provider target registry.

For a populated guide, use `/demo/channels.m3u8`. All 72 channels have
matching XMLTV IDs, local logos and a rolling HLS manifest at
`/demo/live/<streamId>.m3u8`. Each segment is a local MPEG-TS clip. Use `/demo/manual.m3u8` for the manual
mapping walkthrough.

### Stream stub endpoints

```
GET /live/<username>/<password>/<streamId>.m3u8
GET /movie/<username>/<password>/<streamId>.<ext>
GET /series/<username>/<password>/<streamId>.<ext>
```

Ordinary scenarios redirect to a public HLS test stream. The marketing
accounts serve local HLS and MPEG-TS for live TV. Movies and series serve
local byte streams for download tests. The slow and dropping
episode scenarios have their own stream behavior. With the control plane
enabled, every stream/timeshift route for the performance credentials returns
`410` without a redirect or outbound request. `/playlist.m3u` is also `410` in
that mode. This keeps formal performance fixtures local-only; normal
control-disabled E2E behavior is unchanged.

---

## Key Response Shapes

### `get_account_info`

```json
{
    "user_info": {
        "username": "user1",
        "password": "pass1",
        "status": "active",
        "exp_date": "4102444799",
        "is_trial": "0",
        "active_cons": "1",
        "max_connections": "2",
        "allowed_output_formats": ["m3u8", "ts", "rtmp"]
    },
    "server_info": {
        "url": "http://localhost:3211",
        "port": "3211",
        "timezone": "UTC",
        "timestamp_now": 1234567890
    }
}
```

### `get_live_categories` / `get_vod_categories` / `get_series_categories`

```json
[
  { "category_id": "101", "category_name": "News", "parent_id": 0 },
  ...
]
```

### `get_live_streams` (sample item)

```json
{
    "num": 1,
    "name": "Acme Corp TV",
    "stream_type": "live",
    "stream_id": 10000,
    "stream_icon": "https://picsum.photos/seed/live-10000/100/100",
    "epg_channel_id": "channel-10000.mock",
    "category_id": "101",
    "tv_archive": 0,
    "tv_archive_duration": 0
}
```

### `get_short_epg` (sample item)

```json
{
    "epg_listings": [
        {
            "id": "1000000",
            "epg_id": "channel-10000.mock",
            "title": "base64encodedTitle",
            "description": "base64encodedDescription",
            "start": "2024-01-01 12:00:00",
            "end": "2024-01-01 12:30:00",
            "start_timestamp": "1704110400",
            "stop_timestamp": "1704112200"
        }
    ]
}
```

Note: `title` and `description` are **base64-encoded**, matching the real Xtream API.

### `get_simple_data_table` / `get_simple_date_table`

Both actions return the same full per-channel schedule shape:

```json
{
    "epg_listings": [
        {
            "id": "10000-current",
            "epg_id": "channel-10000.mock",
            "title": "base64encodedTitle",
            "description": "base64encodedDescription",
            "start": "2026-04-05 04:30:00",
            "end": "2026-04-05 05:00:00",
            "start_timestamp": "1775363400",
            "stop_timestamp": "1775365200",
            "channel_id": "channel-10000.mock"
        }
    ]
}
```

The legacy `get_simple_date_table` typo alias exists because real Xtream panels
sometimes only respond to that misspelled action.

### `get_series_info` (structure)

```json
{
  "seasons": [
    {
      "id": 3000100, "name": "Season 1", "season_number": 1,
      "episode_count": 8, "air_date": "2022-05-14",
      "cover": "https://picsum.photos/seed/season-30001-1/300/450"
    }
  ],
  "info": { "name": "...", "cover": "...", "plot": "...", "cast": "...", ... },
  "episodes": {
    "1": [
      {
        "id": "80001", "episode_num": 1, "title": "Series Name S1E1",
        "season": 1, "container_extension": "mkv",
        "info": { "duration_secs": 2400, "rating": 8.3, ... }
      }
    ]
  }
}
```

---

## Scenarios

| Key (`username:password`) | Seed  | Categories                 | Items/cat | Account status |
| ------------------------- | ----- | -------------------------- | --------- | -------------- |
| `user1:pass1`             | 1001  | 8 each                     | 40        | active         |
| `large:large`             | 9999  | 20 each                    | 200       | active         |
| `stress:stress`           | 7777  | 16 each                    | 120       | active         |
| `performance:performance` | 91001 | live:60, vod:20, series:20 | 1,000     | active         |
| `series:series`           | 2002  | live:3, vod:4, series:15   | 30        | active         |
| `minimal:minimal`         | 3003  | 2 each                     | 5         | active         |
| `epg:epg`                 | 6006  | live:2, vod:1, series:1    | 3         | active         |
| `epglong:epglong`         | 6006  | live:2, vod:1, series:1    | 3         | active         |
| `tzoffset:tzoffset`       | 6006  | live:2, vod:1, series:1    | 3         | active         |
| `emptyvod:emptyvod`       | 7007  | 2 each                     | 5         | active         |
| `edge:edge`               | 53000 | live:4, vod:1, series:0    | curated   | active         |
| `marketing:marketing`     | 8020  | live:8, vod:4, series:2    | curated   | active         |
| `versions:versions`       | 8020  | marketing, one movie as 4K, FHD and HD | curated | active |
| `streamdrop:streamdrop`   | 8181  | series:1                   | 1         | active         |
| `expired:expired`         | 4004  | 4 each                     | 10        | Expired        |
| `inactive:inactive`       | 5005  | 4 each                     | 10        | Disabled       |
| `<any other>`             | hash  | 6 each                     | 30        | active         |

### Synthetic EPG schedules

Generic live EPG, marketing EPG and `/demo/guide.xml` use
`generateSyntheticEpg` from `@iptvnator/shared/marketing-fixtures`.
A channel key and UTC day seed choose fictional shows and varied durations:
short news bulletins, documentaries, films and football, American football and
ice-hockey broadcasts with invented teams. Marketing channels use their own
eleven-show profiles. A station opens a new block at or after 05:00, 11:00,
17:00 and 22:00 UTC, with a fixed offset of zero to 55 minutes in five-minute
steps. Shows cross midnight and join without gaps or overlaps.
Scheduled catalog titles share their descriptions with VOD and include
programme-level poster icons in the XMLTV feed.
Overlapping requests retain the same programme IDs and times, independently of
request order and Faker state. A day seam can shorten its final programme.

Generic Xtream schedules cover two days back and three days forward. Marketing
Xtream, Stalker and XMLTV share the same schedule for two days back and seven
days forward. Times are UTC seconds internally; adapters keep each protocol's
encoding and date-string format. Restart/reset regenerates the current window.
Dedicated timezone/catch-up regression fixtures, isolated tests with prescribed
boundaries and locked performance/charset datasets keep their explicit times;
they exercise specific edge cases or comparable benchmark workloads.

### `epg:epg` fixture details

This scenario is reserved for Xtream EPG tests:

- live category `EPG Focus` contains deterministic channels such as `Timezone News`
- `Timezone News` serves a `get_short_epg` window and a full
  `get_simple_data_table` schedule. The current programme ends 15 minutes
  after the fixture is generated so it stays on air throughout the test.
- the full schedule includes a program that spans a UTC midnight boundary and another program after midnight
- raw `start` / `end` strings are intentionally offset from `start_timestamp` / `stop_timestamp`

That deliberate mismatch lets Electron tests verify the renderer uses timestamp
fields for sorting, current-program selection, progress bars, and local clock
labels instead of trusting provider-local strings.

Timeshift URLs of `epg` and `epglong` play the local MPEG-TS clip
(`src/fixtures/live.mpegts`). `epglong:epglong` is the same fixture with
`LONG_PROGRAMME_TITLE`, a 120-character title, on the past programme, for
the catch-up seek bar's label bounds; `epg:epg` keeps its short titles,
which other tests assert verbatim.

### `streamdrop:streamdrop` fixture details

Its three episodes play the local 60 s Matroska clip
(`src/fixtures/episode.mkv`, generation command in the fixtures README) with
byte ranges, but `dropping-episode.ts` cuts the first response that reaches
35 % of the file and answers 403 for the next 4 s, so ffmpeg's own HTTP
reconnect fails and mpv reports EOF mid-episode. `POST /reset` re-arms the
drop. The Electron E2E `embedded-mpv-series-stream-drop.e2e.ts` uses it to
check that Embedded MPV resumes the episode instead of autoplaying the next
one (issue #1902).

### `edge:edge` diagnostics

Use the [diagnostic guide](../development/cinematic-demo.md#diagnostic-sources)
for URLs and expected results. This account shares IDs and cases with both
`/demo/edge.m3u8` and Stalker. The separate `/demo/edge.xml` guide covers
one day back and two days forward. The provider API preserves empty
schedules and returns `info: []` for the sparse movie.

### `marketing:marketing` fixture details

Use this scenario for screenshots and local exploration. The alternate
marketing account presents the same catalog for multi-source matching.

- The shared catalog in `@iptvnator/shared/marketing-fixtures` provides
  53 movies, 12 series and 72 live channels to both mock portals. Each series
  has three seasons of six episodes. Artwork and provider identities stay
  stable between requests. The first 20 showcase movies still lead the grid.
- Import `http://localhost:3211/demo/channels.m3u8` for the same live lineup
  in an M3U player. The playlist links the rolling XMLTV schedule at
  `/demo/guide.xml`. The same guide is available at `/demo/guide.xml.gz`.
  The mapping tutorial uses `/demo/manual.m3u8` with deliberately unmatched guide IDs.
  The small protocol-specific playlists keep their own test scenarios.
- All 65 titles have original portrait and landscape WebP files in
  `apps/xtream-mock-server/public/marketing/{poster,backdrop}/`. Seasons
  use the series poster. Episodes use a related landscape or one of two
  dedicated stills in `episode/`. Existing Xtream artwork URLs ending in
  `.svg` serve WebP bytes when available. Live logos and fallback images
  are generated SVGs.
- `manifest.json` in the same directory records the final image prompts,
  provenance and dimensions. Follow the [demo guide](../development/cinematic-demo.md)
  to launch the populated dashboard, validate assets or capture release
  screenshots. Ordinary startup and captures require no external services.

### Fictional TMDB API

Normal mode installs `src/app/tmdb-fixtures.ts` alongside the TV media fixtures.
The `/tmdb/3` API derives movie and series metadata from the existing marketing
generators, keeping titles, provider IDs, dates, descriptions, genres, ratings
and credits consistent. Fictional country data, deterministic person IDs and
SVG portraits complete the detail layout without real accounts or metadata.

- `GET /tmdb/3/configuration` supplies a key-validation response.
- `GET /tmdb/3/search/movie` and `/search/tv` match exact titles ignoring
  case, optionally constrained by year. `/search/multi` matches partial names
  across movies, series and fictional people.
- `GET /tmdb/3/movie/:id` and `/tv/:id` include credits, classification
  and recommendations drawn from other catalog entries.
- `GET /tmdb/3/trending/{movie,tv}/week` returns the synthetic popularity
  ranking. `/discover/{movie,tv}` supports year, genre and country filters.
  Listings return a maximum of 20 items per page.
- `GET /tmdb/3/tv/:id/season/:season` returns the curated episode names,
  descriptions and still paths.
- `GET /tmdb/3/person/:id` returns a fictional biography and combined credits.
- `GET /tmdb/t/p/:size/:kind/:slug` serves local synthetic portraits or redirects
  to the existing local poster, backdrop and episode artwork routes.

Unknown detail/person/season IDs return 404. Keys and tokens are ignored; no
request is forwarded to TMDB. Performance-control mode does not install these
routes. `apps/tv-e2e/src/marketing-tmdb.ts` intercepts the normal TMDB API/image
origins for the presentation scenario, so production clients retain their
existing TMDB configuration and opt-in behavior. The browser's external-request
guard remains active for everything else.

### `performance:performance` fixture details

This scenario is reserved for local performance captures:

- exactly 60 live categories/60,000 channels, 20 VOD categories/20,000 movies,
  and 20 series categories/20,000 series
- exactly 1,000 catalog items in every category
- fixed IDs, timestamps, ratings, names, and one lazy season/episode generated
  from indexes rather than Faker, `Date.now()`, or `Math.random()`
- empty/local-only artwork and direct-source fields
- VOD and series detail records are materialized only on request
- preparation and manifest hashing happen before the timed application request

### Electron Xtream performance benchmark

Run a formal benchmark from a clean worktree with the standard CDP endpoint
available at `127.0.0.1:9222`:

```bash
perf_output="$PWD/dist/performance/$(date -u +%Y%m%dT%H%M%SZ)-xtream"
IPTVNATOR_PERF_OUTPUT_DIR="$perf_output" \
IPTVNATOR_PERF_VARIANT=baseline \
NX_TASKS_RUNNER_DYNAMIC_OUTPUT=false \
pnpm nx run electron-backend-e2e:benchmark-xtream --skip-nx-cache
```

The target starts an isolated control-enabled mock server on
`127.0.0.1:3221` and uses only the synthetic `performance:performance`
credentials and fixture. It covers initial import, refresh, deletion,
cancellation during import, and navigation/search/UI interaction during a
background operation. Every scenario has one warm-up, five measured
iterations, and one diagnostic iteration. Only the five measured iterations
of a clean formal run can have `validForComparison: true`.

Capture setup and operation measurement are separate boundaries. The harness
first installs and arms the main, renderer, and worker capture infrastructure;
it then starts the main measurement and renderer operation window immediately
before triggering the user operation. Profiler attachment, fixture preparation,
and other setup outside that operation window are not application work. Because
`database.worker` is persistent but created lazily, the harness awaits the
read-only `window.electron.dbGetAppPlaylists()` preload call immediately after
installing main capture. Its result is discarded: this pre-arm only guarantees
that the exact worker can be profiled and happens before seed or measured
capture.

Each scenario pins the exact worker requests, phases, IPC calls and their
order. They follow the app, not the other way round:

- An import saves the opened section first, so a new source loads VOD, then
  Live, then Series, and `xtream-cancel-import` cancels the VOD write.
- Before the VOD list and the Series list are read, the window asks for their
  first page (`DB_GET_CONTENT_HEAD`, no worker phase): two requests in an
  import or a refresh, one in `xtream-cancel-import`, which stops at VOD.
- `xtream-refresh-large` covers the in-place refresh: every section is
  downloaded (categories and content together), then the saved rows are kept
  and the new answer is merged into them, and the source is opened once from
  SQLite. The delete step still collects the user data and reports the rows
  it looked at, but removes nothing: its write phase reports 0 items. The
  seed import stores no fingerprint, so this refresh is never skipped as
  unchanged; the fixture answers with the same catalog, so the merge keeps
  every row and writes only the positions a first refresh after an import
  stores once. A run that opens the source twice fails with
  `xtream-main-settlement-invalid`; that is an app race, not a harness fault.
- `xtream-background-ui` uses the app during the same refresh. The type filter,
  the dashboard and the way back to Sources start while sections download; the
  sort and the search wait for the first save. Every action must finish before
  the last section is saved, which ends the interaction window. The app does
  not open a source the user has left, so the journey opens it itself once its
  row offers another refresh; that opening ends the iteration total. The
  dashboard adds three list reads and at most one `get_vod_info` for its hero,
  which is absent when the journey leaves before the hero asks.

A renderer chunk without a source map is accepted only when it contains
nothing but imports and one re-export; its bytes are still part of the build
identity. `DEBUG` is allowed only with the app's own proxy-agent suppression
value.

The renderer heartbeat is sampled on a fixed 50 ms deadline grid. One CDP
delivery records every elapsed grid point, and successful capture shutdown
waits for an in-flight delivery before performing one terminal-clipped drain.
The iteration fails closed if the resulting sample count does not cover the
complete operation window; this avoids coordinated omission when renderer work
delays multiple heartbeat deadlines.

Diagnostic profiles are evidence envelopes, not comparison totals. Starting
Chromium tracing and the CPU profilers can add a short pre-trigger setup segment
that contains no application workload; the raw boundary timestamps preserve
that segment explicitly. Formal summaries compare only the five measured runs,
never warm-up or diagnostic totals.

CPU scopes in the summary are intentionally not interchangeable. Electron main
CPU uses `process.threadCpuUsage()` and is labeled
`electron-main-thread`. Database-worker CPU is the sum of thread CPU from valid,
non-overlapping request work and is labeled
`sum-valid-request-thread-cpu`; it is neither process-wide CPU nor a whole-worker
sample.

Scenarios that need an existing portal seed it outside the measured iteration.
Seed completion is authoritative only after a successful
`store.xtream-import-terminal` renderer phase marker, the matching terminal DOM
gate, and two consecutive painted `requestAnimationFrame` frames. The harness
then verifies main-process settlement before rolling over to the measured
capture; merely seeing the catalog or loading overlay disappear is not a seed
terminal.

For an end-to-end wiring check, run smoke mode with one comparison-ineligible
measured iteration per scenario. An unused loopback CDP port may be selected
when the formal port is occupied:

```bash
perf_output="$PWD/dist/performance/$(date -u +%Y%m%dT%H%M%SZ)-xtream-smoke"
IPTVNATOR_PERF_OUTPUT_DIR="$perf_output" \
IPTVNATOR_PERF_VARIANT=smoke \
IPTVNATOR_PERF_SMOKE=1 \
IPTVNATOR_PERF_CDP_PORT=9322 \
NX_TASKS_RUNNER_DYNAMIC_OUTPUT=false \
pnpm nx run electron-backend-e2e:benchmark-xtream --skip-nx-cache
```

The manifest, summary, per-iteration JSON, traces, CPU profiles, and heap
snapshots stay under the git-ignored `dist/performance/` tree. Never commit
those artifacts, and never substitute real credentials, portal URLs, or
provider data.

---

## Playwright Integration

### Configuration (`apps/web-e2e/playwright.config.ts`)

The mock server is listed as a third `webServer` entry:

```typescript
{
  command: 'node --import tsx apps/xtream-mock-server/src/main.ts',
  env: {
    NODE_ENV: 'development',
    TSX_TSCONFIG_PATH: 'tsconfig.base.json',
  },
  url: `http://localhost:${process.env['XTREAM_MOCK_PORT'] ?? '3211'}/health`,
  reuseExistingServer: !process.env['CI'],
  cwd: workspaceRoot,
}
```

Every mock-server `webServer` entry uses this launch form, never
`pnpm nx run …:serve`. The web and Electron E2E configs
(`apps/web-e2e/playwright.config.ts`,
`apps/electron-backend-e2e/playwright.config.ts`) start both the Stalker and
the Xtream mock. The journeys and Xtream benchmark configs start only the
Xtream mock, on their own loopback ports. The packaged and other performance
configs start no mock.
Playwright stops a `webServer` by sending `SIGKILL` to the process group it
spawned (`taskkill /T /F` on Windows), and Nx `run-commands` starts its command
in a detached process group of its own. The kill therefore reached only
`pnpm`/`nx`, and the `tsx` server was reparented and kept the port, which made
the next run fail with "…/health is already used" or, with
`reuseExistingServer`, silently reuse a stale server. `node --import tsx` keeps
the server a single process in Playwright's group. `TSX_TSCONFIG_PATH` stands in
for the serve target's `--tsconfig` flag and is required for the `@iptvnator/*`
path aliases. `project-config.spec.ts` pins which configs start which mock,
and fails if any of them launches a mock through Nx or a new config starts one
without being listed there. The `serve` targets remain the entry point
for starting a mock by hand, and no E2E target may depend on them: with no
Nx-launched server, `@nx/playwright` infers the atomized `e2e-ci--*` targets
as non-parallel, and Nx refuses to run a non-parallel task that depends on a
continuous `serve` task. The same spec guards the `e2e*` entries of `nx.json`
`targetDefaults` and every target in the `apps/*-e2e` `project.json` files. The web-e2e `web-backend` entry uses the same
launch form; see [PWA web backend](pwa-self-hosted.md#web-backend).

Playwright, not Nx, starts every E2E server, including the web dev server.
`@nx/playwright/plugin` infers a continuous `serve` dependency from a
`pnpm nx run <project>:serve` webServer only while `reuseExistingServer` is
true, which the configs set only when `CI` is unset. It also sets
`parallelism: false` on a target when a webServer has an `env` or a plain
`node` command, because no Nx task covers that server. Nx refuses to run a
non-parallel task that depends on a continuous task, so the inferred
`web-e2e:e2e` failed locally with "do not support parallelism but depend on
continuous tasks" and passed only in CI. Therefore:

- `apps/web-e2e/project.json` sets `e2e.dependsOn` to `[]`, and the filtered
  `e2e-ci--src/*.e2e.ts` target default in `nx.json` does the same for the
  per-file web targets. The per-file Electron targets depend only on
  `electron-backend:build-e2e`.
- The plugin runs with `waitForWebServer: false`, because no target consumes
  its `e2e--wait-for-webserver` readiness task. Playwright's own URL probe
  covers readiness.
- `pnpm run e2e:task-graphs:validate` (`tools/nx/check-e2e-task-graphs.mjs`)
  builds each Playwright target's task graph with Nx's own validation, once
  with `CI` unset and once with it set.

### Request Interception

The Angular PWA calls `localhost:3000/xtream?...`. Playwright intercepts these:

```typescript
await page.route('**/localhost:3000/xtream**', async (route) => {
    const originalUrl = new URL(route.request().url());
    const mockUrl = new URL('http://localhost:3211/xtream');
    originalUrl.searchParams.forEach((v, k) => mockUrl.searchParams.set(k, v));
    await route.continue({ url: mockUrl.toString() });
});
```

---

## Extension Points

- **Add new actions**: Implement a handler function and add a `case` in `routes/dispatch.ts`
- **Add new scenarios**: Add an entry to `SCENARIOS` in `scenarios.ts`
- **Add deterministic EPG fixtures**: Extend `ScenarioConfig.epgFixture` and populate `epgListingsByStreamId` in `data-store.ts`
- **Refresh release artwork** using the [artwork guide](../development/cinematic-demo.md#artwork-and-prompts)
  and finish with `pnpm release:artwork:validate`
- **Adjust data volume**: Change `itemsPerCategory`, `seasonsPerSeries`, or `episodesPerSeason` per scenario
- **Custom stream URLs**: Edit the normal-mode HLS stub redirect in
  `app/server.ts`; never enable it for the performance fixture
