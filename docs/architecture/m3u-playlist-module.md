# M3U Playlist Module Architecture

This document describes the M3U playlist module architecture, which handles traditional M3U/M3U8 playlists (as opposed to Xtream Codes or Stalker Portal).

## Overview

The M3U playlist module provides:

- Channel list display with virtual scrolling (90,000+ channels support)
- EPG (Electronic Program Guide) integration
- Favorites management with drag-and-drop reordering
- Channel grouping, search, and per-list channel sorting
- Per-playlist group visibility management in the groups view
- Video playback with multiple player backends

## In-memory playlist state

The NgRx playlist entity map holds metadata only. Parsed channels live in the
active `channels` cache; the full source record remains in persistence and in
owned action payloads used by effects. Shared-source inventory replacement keeps
the active cache and removes deleted metadata without retaining another parsed
payload. Shared hydration replaces the active channels while preserving local
favorites and EPG preferences, and clears any previously retained entity payload.
Catalog-only refreshes also retain the current profile's projected history;
the persisted playlist's raw `recentlyViewed` never replaces that projection.

## Adding a URL source

The Add playlist dialog acquires a definition through
`DataService.fetchPlaylistDefinition()` before dispatching the import action.
Acquisition keeps the form open, disables repeated submission and method changes,
and announces loading. Failure leaves the URL, title and user agent editable with
a localized inline error; HTTP(S) validation requires a hostname. Electron keeps
its explicit TLS-host trust flow: the inline action stays inside the dialog's
keyboard focus scope, opens the existing confirmation, and retries only the same
owned draft after approval.
Inline failures retain a provider's network error identifier beside the translated
message (uppercase letters, digits and underscores, at most 48 characters).
Raw provider messages and URLs are never rendered as diagnostic details; editing
the form or starting another attempt clears the identifier.

Cancel, Escape, backdrop dismissal, navigation during acquisition and destruction
retire the dialog's operation and cancel the PWA download, including in the
embedded Android backend and through the paired Android bridge. A retired result
cannot save a source or navigate, even if an Electron IPC request finishes later.
Only an owned success dispatches the
existing add-by-URL action and closes the dialog. OS/file import admission and
serial persistence remain on their existing paths.
An omitted title retains the Electron URL-derived fallback. The owned dispatch
keeps the `M3U_IMPORT_DISPATCH` performance-phase boundary; cancelled results
emit neither a dispatch nor a benchmark phase.

Switching between the dialog's forms captures each form's raw values in
dialog-local memory and restores them after its child form mounts. This includes
a selected file, provider identity fields and Stalker device-ID derivation.
Restored password inputs start masked. The paste view keeps its text the same
way. Adding or editing a recognized source replaces that form's earlier draft.
Closing or destroying the dialog discards all drafts; they are never written to
browser storage.

The dialog opens on its paste view. "Add source" there mounts the recognized
source's form hidden (`[hidden]` and `inert`), fills it from the candidate and
submits it through the form's own path (`createQuickAdd` in `quick-add.ts`), so
the quick path and the manual forms share one check, one cancellation and one
save. A candidate whose values the form rejects reveals the form instead of
submitting.

### Adding a list of sources

`detectProviderImportList()` (`provider-import-list.util.ts` in
`libs/shared/interfaces`) runs before the single-source detector. It cuts the
paste into blocks (a line that names a whole source, or the lines that build one
up), runs the single-source detector on each block and drops repeats. A MAC
without a portal of its own belongs to the portal above it; when such MACs carry
their own serial number, device IDs or login, each is read as its own block. It
returns `null` for
fewer than two sources, for playlist text, and for one subscription offered in
several forms (one host, each source type once); those keep the single-source
view. One paste holds up to 200 sources.

`createSourceListAdd()` (`source-list/` in the import feature) owns the state.
Unlike the quick path it mounts no form, because it works on many sources at
once: `createSourceChecks()` calls the services behind the forms
(`XtreamConnectionTestService`, `StalkerPortalDiscoveryService`,
`fetchPlaylistDefinition()`), and `stalkerImportFields()` builds the Stalker
fields for both paths.

- Nothing is sent before a button is pressed. A check asks three servers at a
  time and each server for one account at a time: providers block addresses that
  log in to many accounts at once. The budget is 10 s for an Xtream account and
  30 s for a portal or a playlist. A server that stays silent once is not asked
  about its other accounts in that run.
- Only a source that passed stays ticked. An Xtream account or an unreachable
  portal can be ticked again; a portal's refusal and a link without a playlist
  cannot, because neither may be stored.
- "Check again" asks only about what has not passed. Stop keeps the answers
  already received.
- Adding reuses what the check obtained (the downloaded playlist, the portal
  session). "Add without checking" downloads the playlists only, and stores a
  portal under the endpoint its address suggests; portal repair probes it on the
  first failure.
- Sources are stored through `addPlaylist` with `inBackground: true`: the effect
  skips navigation and answers with `addPlaylistSettled`, so a refused write is
  reported as not added.
- A source counts as already added by server and login, portal host and MAC, or
  playlist URL.

## Desktop upgrades from legacy profiles

v0.19.0 stores the complete source list in IndexedDB database `iptvnator`,
version 1, store `playlists`, key path `_id`. Source type is inferred from
`serverUrl` (Xtream), `macAddress` (Stalker), or the M3U fields; the last-used
source does not select which records are migrated. Settings live separately
in `ngStorage`, and player preferences also use localStorage. SQLite already
holds the Xtream catalogs opened in v0.19, including favorites and history;
it is not the authoritative inventory of configured sources.

The published v0.19 Linux DEB's `app.asar/package.json` names the app
`electron-backend`. Later packages set `productName: IPTVnator`. Electron
resolves different `userData` directories from those identities; a later
`app.setName('iptvnator')` does not reset the cached path. The shared
`~/.iptvnator/databases/iptvnator.db` is independent of that path, so cached
Xtream sources can remain visible while the complete IndexedDB list is in
the older profile. Linux usually places these profiles below `~/.config/`.
Snap/Flatpak confinement and a changed installation type can give them
different roots; recovery does not scan unrelated profiles or sandbox roots.

`electron-profile-bootstrap.ts` runs before eager main-process imports such
as `electron-conf`. If the current profile has no IndexedDB, Local Storage,
Preferences, or `config.json` yet, it reuses the known `electron-backend` profile containing
`IndexedDB/file__0.indexeddb.leveldb`, preserving its settings as well. It never
switches an already-used current profile. E2E overrides keep both profiles and
SQLite under the isolated test root.

`PlaylistsService` sends the complete current-profile IndexedDB list through
`DB_MIGRATE_APP_PLAYLISTS`. The worker validates every ID (including duplicates)
and commits all rows plus `m3u-playlists-indexeddb-to-sqlite-v1` in one synchronous
transaction. Any malformed source or failed write rolls back the entire batch;
restarting retries it. Original IndexedDB records remain in place. Full SQLite
rows with a `payload` are authoritative and are skipped. Cache-only Xtream rows
receive the IndexedDB source configuration (cached credentials can be stale),
retaining creation/import timestamps and all linked catalogs, favorites,
history and playback positions. No provider connection is needed. Migration
preserves stored data; it does not create missing provider catalogs or translate
unrelated historical formats into new features.

For an already-used current profile, a separate native recovery offer defaults
to **Keep current sources**. **Recover all missing sources** explicitly explains
that it may also restore sources intentionally deleted after upgrading. There
is no pre-existing deletion ledger that can distinguish these from omissions,
so recovery is never automatic. Close the old version before accepting.
Recovery opens a disposable copy of the old IndexedDB, never the original,
and keeps current settings and full source records. Its separate atomic receipt
`playlists-electron-backend-profile-v1` prevents any subsequent replay, including
after source deletion. Declining records `declined`; starting the app with
`--recover-legacy-playlists` offers it again. That switch does not bypass consent
or replay a completed recovery. A recovery read/write error leaves current
sources usable, reports the failure, writes no successful receipt, and can be
retried on restart.

If the old profile is absent, unreadable, in another sandbox, or was already
cleared by an earlier successful migration, missing source data cannot be
reconstructed from the current SQLite cache. Restore a backup or recreate those
sources; do not clear migration flags to force a blind replay.

SQL initialization also creates indexes on added columns only after the column
migrations. In particular, `idx_content_epg_channel` must follow the addition of
`content.epg_channel_id`; creating it in the initial CREATE TABLE pass aborts
initialization on the v0.19 schema before the playlist migration can run.

Initial workspace routing waits for settings and XMLTV source reconciliation.
Removing a large obsolete EPG cache can therefore delay the first view even
after legacy recovery is declined. `AppStartupStatusComponent` shows preparation
until both the initial routed component and source inventory are ready; routed
content stays hidden from pointer and keyboard interaction during that interval.
There is no estimated percentage or timeout that bypasses reconciliation.

Source inventory reads recreate the storage request for one automatic retry
after 300 ms. Exhausted retries emit `Load Playlists Failure` without raw error
details and leave `allPlaylistsLoaded` false. The startup error offers Retry,
which dispatches a fresh load without restarting or changing saved sources.
Before publishing a successful inventory, the effect waits for settings loading
to register initial cleanup, then waits for any active EPG reconciliation and retries the last failed synchronization using its committed,
normalized global URLs. A settings-read failure never supplies defaults to this
retry; a newer successful synchronization clears the failure instead of replaying
an older source set. Repeated cleanup failure leaves Retry available.
Every inventory load clears readiness, including reloads after backup import,
so a later read failure also exposes Retry. A successfully loaded empty inventory
is distinct from a failed read. The preparation/error surface remains a native
window drag region, with Retry excluded so it stays clickable. Its static,
monochrome SVG watermark inherits the theme heading color, fades toward the
content, and is clipped, pointer-transparent and hidden from assistive technology.

Validation: `electron-backend-e2e:e2e-ci--src/legacy-playlist-migration.e2e.ts`
seeds the exact v0.19 IndexedDB schema and verbatim SQL CREATE statements with
61 Stalker sources, three Xtream sources, M3U, and linked cached user data.
It exercises source-list UI, alternate last-used sources, retained settings,
recovery consent, existing data, write failure, restart, and deletion after
migration. The refusal case holds a mocked recovery dialog pending until startup
reaches it, then checks that Sources renders the current source in the same
launch. Native operating-system dialogs still require separate manual verification.
The same suite holds EPG reconciliation pending and injects failed metadata reads
to check preparation, error feedback and recovery through Retry, including a
second failure after importing a backup into an already loaded session. These use
controlled IPC faults rather than adding a large, timing-dependent database to CI.
Local macOS Electron verification does not substitute for installed
Linux Mint MATE, Snap, or Flatpak upgrade testing.

## Module Structure

```
┌─────────────────────────────────────────────────────────────────────┐
│                         VIDEO PLAYER PAGE                            │
│          libs/playlist/m3u/feature-player/src/lib/video-player/     │
├─────────────────────────────────────────────────────────────────────┤
│  ┌─────────────┐  ┌──────────────────────┐  ┌────────────────────┐ │
│  │   Sidebar   │  │    Video Player      │  │  EPG Timeline      │ │
│  │             │  │  (ArtPlayer/Video.js)│  │  (panel below)     │ │
│  │ ┌─────────┐ │  │                      │  │                    │ │
│  │ │Channel  │ │  │                      │  │                    │ │
│  │ │List     │ │  │                      │  │                    │ │
│  │ │Container│ │  │                      │  │                    │ │
│  │ └─────────┘ │  │                      │  │                    │ │
│  └─────────────┘  └──────────────────────┘  └────────────────────┘ │
└─────────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────────┐
│                        NgRx STORE (m3u-state)                        │
│                         libs/m3u-state/                              │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐  │
│  │ Playlist │ │ Channel  │ │   EPG    │ │Favorites │ │  Filter  │  │
│  │ Reducer  │ │ Reducer  │ │ Reducer  │ │ Reducer  │ │ Reducer  │  │
│  └──────────┘ └──────────┘ └──────────┘ └──────────┘ └──────────┘  │
└─────────────────────────────────────────────────────────────────────┘
```

## M3U Parsing (`iptv-playlist-parser` fork)

All four parse call sites (Electron `playlist-source.ts` import, `playlist-refresh.worker.ts`, `web-backend` `/parse`, PWA `playlists.service.ts`) use the
[4gray/iptv-playlist-parser](https://github.com/4gray/iptv-playlist-parser) fork, pinned by commit SHA in `package.json`. The fork tracks upstream
`freearhey/iptv-playlist-parser` (currently synced to v0.15.2) plus three deliberate deltas iptvnator depends on:

- **`radio` attribute** — `item.radio` (string, `'true'` triggers the radio player, EPG suppression, and external-player gating app-wide). Upstream does not have this field; it must survive every upstream sync.
- **Pipe stripping** — `item.url` is cut at the first `|`; `|User-Agent=` / `|Referer=` params still land in `item.http`. Upstream 0.15.0 stopped stripping, but iptvnator consumes `item.url` verbatim in hls.js/mpv/vlc, catch-up URL building, and url-keyed favorites.
- **`#KODIPROP` lines before `#EXTINF` are preserved** (since `v0.15.2-iptvnator.2`) — Kodi property lines apply to the _next_ list entry, so ones placed above the `#EXTINF` are buffered and attached to that item's `raw` in file order (case-insensitive prefix); other stray `#` lines outside an open item are still dropped. The DASH + ClearKey feature extracts `inputstream.adaptive.license_*` config from `item.raw`, so this delta must survive every upstream sync.

There is intentionally **no URL validation** (upstream removed it in 0.15.0): any non-empty non-`#` line after `#EXTINF` becomes the item URL. This is what fixes issue #1189 (Pluto TV JWT URLs longer than validator's 2084-char IE-era limit used to be rejected, and the stalled item index collapsed the whole playlist into one channel). `#` comment lines and unknown directives are appended to `item.raw` and never treated as URLs.

The behavioral contract is guarded by `apps/web/src/app/iptv-playlist-parser.contract.spec.ts` (jest maps the module to the real parser source) and by the fork's own test suite.

## EPG choice during M3U import

The M3U URL, file and text forms share a default-on EPG checkbox. It only
controls sources declared in the imported M3U; entering a URL does not trigger
a metadata or EPG request. The choice survives import-method switches in the
open dialog and resets for a new import. The paste view shows the same
checkbox once it has recognized an M3U link or M3U text.
Global EPG opt-out hides this checkbox without changing the source's import
preference, so re-enabling EPG can use its declared sources normally.

The self-hosted backend's `/parse` response uses the shared M3U playlist
builder through `createUrlPlaylistImport`
(`@iptvnator/shared/m3u-utils/url-playlist`), including detected and enabled
EPG URLs. URL imports and first-time source projections therefore receive the
same header-derived guide selection as local file and text imports; the
backend only replaces IDs and timestamps with its injected values.

`Playlist.autoImportEpg: false` retains detected addresses as candidates without
enabling them. An absent flag keeps the legacy default-on behavior. Refresh,
local source projection and backup/restore preserve this preference, including
when a new EPG address appears. Explicitly enabled manual sources still work.
New backups write an explicit boolean plus enabled, manual and disabled EPG
sets, so a fresh installation restores all choices, including unknown origins.
Restore applies those saved overrides before the imported preference; empty
arrays clear previous overrides. Legacy archives that omit a field retain that
field from the existing playlist when merged.
An old archive without EPG headers or override fields also retains existing
enabled guide addresses whose provenance was never recorded.
The preference belongs to local playlist state, like manual and disabled EPG
selections, rather than the portable `SourceDefinition` connection.
If the source server deduplicates an import to a canonical ID that is not yet
cached locally, its first projection inherits this import's local EPG choice
and selection. An existing local canonical row retains its device preferences.

## Xtream suggestion during URL import

The URL form locally recognizes known Xtream API/download endpoints carrying
one username and password. It offers an optional handoff to the existing
Xtream form with the normalized server, credentials, entered title and custom
User-Agent. Recognition makes no requests and does not confirm API support;
the existing explicit connection test remains available in the Xtream form.
Links with additional query parameters, fragments, missing or duplicate
credentials stay on the M3U path without a suggestion, since those values
cannot safely be carried by a standard Xtream connection.
Credentials are read directly from the complete URL through the existing
Xtream URL helpers; the provider-message scanner's prose cleanup never runs
on a URL handoff, preserving punctuation and Unicode in account values.

The dialog’s shared import drafts preserve the original M3U link, title and
User-Agent across method switches. The return action uses the same method
switch and cancellation path; accepting the suggestion does not add or convert
a stored playlist. Xtream test requests and
the saved source use the same optional User-Agent.

URL and Xtream import keep User-Agent in the shared native Additional settings
disclosure. Prefilling a nonblank value reveals it; clearing or manually folding
the section keeps the current user-controlled disclosure state. The PWA URL form
shows a short server-transmission summary and retains the full backend trust
explanation in an expandable disclosure.

## User-Agent for URL sources

The M3U URL form accepts an optional User-Agent, including after "Edit
details" on a recognized link. It reuses the playlist editor's translated label and hint. Import
trims the value; an empty or whitespace-only value leaves download defaults
unchanged. A successful import stores it as `Playlist.userAgent`, so the
existing source editor can update it without a schema migration. The editor
also exposes this field for URL sources in the PWA.

Electron carries it in `ElectronBridgePlaylistFetchOptions` alongside TLS
trust options. `playlist-source.ts` sets the HTTP header on the first fetch,
startup auto-update supplies each saved playlist's UA, and explicit refresh
passes it through `PlaylistRefreshPayload` to the refresh worker. The reducer
retains the current UA when a refresh result omits it, preserving repeated
refreshes and playback defaults within the same session. Requests
retain their validated redirect, private-network, TLS, timeout, and cancellation
policies. Download errors use the shared redactor before logging.

The self-hosted PWA passes the optional `userAgent` parameter to `/parse` using
the existing registered `targetId`; the backend sets the upstream header and
returns the value in the playlist. Refresh uses the saved value through the
same proxy. This requires the matching web backend. The browser never sets a
User-Agent header itself, and this does not add custom browser playback-header
support. Electron playback retains existing per-header precedence: channel
headers override playlist defaults. File, text, and portal imports are unchanged.

In the PWA, the source stays busy through the catalog write. A committed
write publishes the updated channels and confirms the refresh. An aborted
write reports a refresh error and keeps the previous catalog available.

Regression coverage uses synthetic UA-gated HTTP endpoints in
`playlist-auto-refresh.e2e.ts` (Electron) and `self-hosted.e2e.ts` (PWA), plus
form, renderer, download, proxy, and refresh-action unit tests.

## Initial URL Import Performance Benchmark (Electron)

The Electron E2E project has a deterministic initial-import benchmark for
10,000-, 50,000-, and 100,000-channel M3U playlists. It uses only generated
fixtures served by an ephemeral `127.0.0.1` HTTP server; provider URLs,
credentials, and playlist data must never be used. Each formal scenario runs
one warm-up, five measured iterations, and one diagnostic iteration in a fresh
Electron process and data directory:

```bash
perf_output="$PWD/dist/performance/$(date -u +%Y%m%dT%H%M%SZ)-m3u-import"
IPTVNATOR_PERF_OUTPUT_DIR="$perf_output" \
IPTVNATOR_PERF_VARIANT=baseline \
pnpm nx run electron-backend-e2e:benchmark-m3u-import
```

Use a new output directory and `IPTVNATOR_PERF_VARIANT=after` for the identical
post-change run. Formal runs require a clean worktree and record the commit,
source-state hash, runtime, and exact fixture identity. A development smoke run
uses one warm-up, one measured iteration, and one diagnostic iteration per
size:

```bash
IPTVNATOR_PERF_OUTPUT_DIR="$PWD/dist/performance/<timestamp>-m3u-import-smoke" \
IPTVNATOR_PERF_VARIANT=smoke \
IPTVNATOR_PERF_SMOKE=1 \
pnpm nx run electron-backend-e2e:benchmark-m3u-import
```

Smoke runs may use a dirty worktree and validate only the harness; they cannot
support a performance claim. If another local application owns port 9222, smoke
only may set `IPTVNATOR_PERF_CDP_PORT` to an unused loopback port; formal runs
fail closed unless CDP uses `127.0.0.1:9222`. Raw captures and JSON results stay
under the gitignored `dist/performance/` tree; preflight rejects a symbolic
link in any existing output-path component before creating artifacts. Headline
distributions contain only the five measured runs: warm-up and diagnostic
profiles are never mixed into them.

The benchmark attributes these non-additive intervals:

| Field                              | Boundary                                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `dataAcquireMs`                    | loopback response acquisition                                                                          |
| `m3uParsingMs`                     | parser call                                                                                            |
| `normalizationMs`                  | parsed-item normalization                                                                              |
| `mainToRendererCloneProxyMs`       | sum of normalized import-result delivery plus the upsert and GET main-response-to-preload-success legs |
| `storeImportDispatchMs`            | renderer import dispatch                                                                               |
| `rendererToMainCloneProxyMs`       | sum of the upsert and GET preload-source-to-main-request legs                                          |
| `mainToDatabaseWorkerCloneProxyMs` | sum of the upsert and GET main-request-to-worker-receive legs                                          |
| `playlistSerializationMs`          | database-worker playlist JSON serialization                                                            |
| `sqliteWriteMs`                    | SQLite upsert, including its autocommit                                                                |
| `sqliteReadMs`                     | SQLite read of the newly persisted playlist                                                            |
| `playlistDeserializationMs`        | database-worker `parseAppPlaylist`, including playlist JSON parsing                                    |
| `databaseWorkerToMainCloneProxyMs` | sum of the upsert and GET worker-response-post-to-main-response legs                                   |
| `storePublishChannelsMs`           | renderer channel publication                                                                           |
| `angularRenderingMs`               | publication end to the terminal two-frame paint proof                                                  |

`ipcStructuredCloneProxyMs` is the explicit sum of the four directional proxy
fields. Each directional field can combine the applicable initial-result,
upsert, and `DB_GET_APP_PLAYLIST` legs. The worker stamps
`responsePostedEpochMs` after request profiling is finalized and immediately
before each response is posted; the database-worker-to-main proxy ends when
main receives that response. These fields are attribution aids, not an additive
waterfall: scheduler work and gaps can remain inside total wall time, and a
proxy can include response construction, dispatch overhead, and structured
clone work. Initial import does not create indexes; `indexAndCommitMs` is
therefore `N/A` with
`indexes-not-created-during-import;sqlite-autocommit-included-in-sqlite-write`.

Instrumentation is development-only, opt-in, fail-neutral, and count-only. It
must not scan or log playlist payloads to generate metadata. Renderer
long-task, frame-gap, and heartbeat samples are clipped to the measured
operation boundary. The external heartbeat uses a fixed 50 ms deadline grid:
each renderer delivery records every elapsed deadline, and successful shutdown
performs one terminal-clipped drain after any in-flight delivery. The capture
fails closed unless the final sample count matches the complete operation
grid, preventing coordinated omission when an import blocks several ticks.
Main capture stops only after the upsert and route-reload GET responses plus
both asynchronous preload success markers have arrived, so return-clone
attribution cannot race capture shutdown. Formal comparison fails closed after
writing raw results if exact-window renderer RSS, database-worker peak
heap/external samples, or the database worker's explicit post-GC heap is
missing or incoherent. Both initial-import database requests in every measured
run must also contain coherent event-loop delay, event-loop utilization, and
thread-CPU metrics; the validity record exposes the exact expected and valid
request counts rather than silently dropping nullable samples. An iteration
failure idempotently stops renderer timers, closes trace listeners/output, and
starts best-effort probe/session teardown without waiting on a wedged renderer
before Electron is closed. A partial capture-start failure performs the same
rollback before it escapes to the benchmark lifecycle.
Diagnostic artifacts require separate renderer, main, and database-worker CPU
profiles plus renderer/main/database-worker heap snapshots and a Chromium
trace; raw profiles remain ignored.

## Playlist refresh (PWA)

The explicit refresh loads `pwa-playlist-refresh.ts` on demand. It publishes
the saved catalog and reports success after persistence resolves. Standalone
storage waits for the IndexedDB transaction to commit. A write failure
reports an error and leaves the saved catalog in place.
`PwaService.refreshPlaylist()` resolves `true` once the catalog is saved and
`false` after it has reported a failed download or write, so callers learn the
outcome through `PLAYLIST_UPDATE`.

## Changing an M3U source

Saving a new URL or file path in the playlist details dialog persists the
source, then awaits `PlaylistRefreshActionService.refreshM3uSource()`, which
settles with `refreshed`, `failed` or `skipped` on both the Electron
(`refreshM3u`) and browser backend (`refreshViaBackend`) paths. The Save button
reads "Loading channels…" meanwhile, and success is reported only after the
refresh. A failure, already explained by the refresh, keeps the saved source
rather than rolling it back (a second write could fail too, and a shared
source would need another revision); the dialog stays open with an inline
status that the channels are still from the previous source, rebased on the
saved row so the next Save retries the load. A skipped load closes the dialog
with a "source saved, refresh to load" message.

## Compact native M3U favorites

`PlaylistsService.mutateM3uFavorites` accepts explicit membership/order intent
and returns only `_id` and `favorites`. The effect hydrates membership without
reloading the full Playlist. It joins the same per-playlist mutation queue as
refresh and deletion, checks the initiating personal scope before/after waits,
and waits for the existing SQLite import migrations before using the worker.

The fast path requires `RuntimeCapabilitiesService.supportsM3uFavoriteMutations`,
standalone Electron storage, the Default (`shared`) personal scope, and an
inactive favorites projection/outbox bridge. PWA/IndexedDB, NAS authority,
personal profiles, previously-used sync projections and old/partial preloads
keep the existing full read/transform/persist or sync path. A compact write
error is surfaced; it never retries through another authority.

`IPTVNATOR_DISABLE_COMPACT_M3U_FAVORITES=1` at Electron launch disables the
capability and restores the legacy route, including the same queue and error
handling. This temporary switch must be removed within two releases after
shipping; review/removal deadline: 2027-02-09, or the second release, whichever
comes first. No table/migration changes are part of this optimization.

## Compact native M3U history

`PlaylistsService.addM3uRecentlyViewed` (a channel was opened) follows the
same rules as compact favorites: it sends the history item alone, the worker
operation `DB_TOUCH_M3U_HISTORY` reads and writes the `recently_viewed` column
in one transaction, and the answer is `_id` and `recentlyViewed` only. It joins
the per-playlist mutation queue and checks the initiating personal scope
before and after waits. The worker applies `touchM3uRecentlyViewed` from
`@iptvnator/shared/interfaces`, which matches the `touch` action of
`mutatePlaylistHistory` for an M3U item; `m3u-history-mutation.spec.ts` in
`libs/services` compares the two.

The fast path requires `RuntimeCapabilitiesService.supportsM3uHistoryMutations`,
standalone Electron storage, the Default (`shared`) scope and an inactive
history sync bridge. Everything else, and the remove/clear actions, keep the
full read/transform/persist or sync path. A compact write error is surfaced;
it never retries through another authority.

Measured on synthetic playlists (Apple Silicon): recording one watched channel
took about 55 / 219 / 1410 ms for 5,000 / 20,000 / 100,000 channels on the
full path, most of it four structured clones of the playlist across the
renderer, main and worker. With the document still in the row the compact
write took 14 / 52 / 272 ms, all of it in the worker, because SQLite rewrote
the whole row; since the document moved to `playlist_payloads` (next section)
the write no longer depends on the playlist size.

`IPTVNATOR_DISABLE_COMPACT_M3U_HISTORY=1` at Electron launch disables the
capability and restores the full path. Remove within two releases.
## M3U document storage (Electron)

On the desktop app an M3U playlist's document (its channels) is stored in
`playlist_payloads`, one row per playlist, not in `playlists.payload`. SQLite
rewrites a whole row, overflow pages included, when any column of it changes,
so with the document in the row every favorite, history or metadata write
cost as much as rewriting the playlist. Xtream and Stalker documents are
small and stay in the column, where `json_*` SQL reads and changes them; the
self-hosted server keeps every document in the column.

- Writers: `writePlaylistRow` / `upsertPlaylistDocument`
  (`playlist-payload.operations.ts`) write the row and the document in one
  transaction. Whole-document upserts and the legacy IndexedDB import go
  through them.
- Readers: `selectPlaylistRows` and `storedPlaylistPayload` resolve the
  document from the column first, then the table: an M3U row holds a
  document only before the move, or when an older release wrote one after
  it, and that one is newer. Full playlist reads, favorite channel
  resolution and the M3U global search use them, and
  `readStandaloneSources` does the same for the retained original profile.
  A new reader of an M3U document must do the same; `playlists.payload`
  alone is NULL for M3U rows.
- Startup: `reconcilePlaylistPayloadTable` runs after `initDatabase()` in the
  main process and moves any document found in an M3U row into the table.
  Contract and downgrade behavior:
  [database README](../../libs/shared/database/README.md#upgrade-compatibility-and-migrations).

Measured on synthetic playlists (Apple Silicon, Electron as Node, median),
with the document in the row and in the table:

| Channels | Document | Favorite write (`DB_MUTATE_M3U_FAVORITES`) | Whole upsert | Whole read |
| --- | --- | --- | --- | --- |
| 5,000 | 2.8 MB | 6.8 ms -> 0.08 ms | 5 -> 6 ms | 4 -> 4 ms |
| 20,000 | 11.4 MB | 25 ms -> 0.10 ms | 27 -> 22 ms | 14 -> 19 ms |
| 100,000 | 57.3 MB | 194 ms -> 0.07 ms | 106 -> 107 ms | 99 -> 87 ms |

In the app (`journeys-m3u-favorites`, same machine, p50 of five iterations,
adding one favorite; "row" is the same build with the kill switch):

| Channels | Write handler | Click to last database call | WAL per mutation |
| --- | --- | --- | --- |
| 1,000 | 2.9 -> 2.2 ms | 14.9 -> 13.2 ms | 0.5 MB -> 4 KB |
| 10,000 | 18.5 -> 8.0 ms | 40.0 -> 29.2 ms | 5.0 MB -> 4 KB |
| 50,000 | 89.1 -> 33.0 ms | 168.6 -> 104.4 ms | 25.0 MB -> 4 KB |
| 100,000 | 188.5 -> 70.0 ms | 377.1 -> 224.7 ms | 50.0 MB -> 4 KB |

What remained scaled with the playlist because the dashboard's favorites
rail (`DashboardDataService`, alive once the dashboard has been opened)
answered every mutation with three `DB_GET_APP_PLAYLIST_FAVORITE_CHANNELS`
reads, each parsing the whole document in the worker, the first of them
queued ahead of the write. `M3uFavoriteLoadCoalescer`
(`dashboard-m3u-favorite-loads.ts`) now shares one read between requests
with the same fingerprint and delays a refresh of a list that is already
shown by 150 ms, so the write goes first:

| Channels | Write handler | Click to acknowledgement | Database calls per mutation |
| --- | --- | --- | --- |
| 1,000 | 2.2 -> 1.4 ms | 7.9 -> 7.0 ms | 8 -> 4 |
| 10,000 | 8.0 -> 1.3 ms | 13.7 -> 7.2 ms | 8 -> 4 |
| 50,000 | 33.0 -> 1.3 ms | 39.3 -> 7.8 ms | 8 -> 4 |
| 100,000 | 70.0 -> 1.2 ms | 76.3 -> 8.1 ms | 8 -> 4 |

The one remaining read still parses the document (about 70 ms for 100,000
channels, in the worker, after the acknowledgement), and because of the
delay it ends about 150 ms later than before for small playlists
(`clickToDatabaseWorkEndMs` 13 -> 161 ms at 1,000 channels, 225 -> 231 ms
at 100,000). `localStorage['dashboard:m3u-favorite-loads'] = 'off'` restores
a read per request. Remove within two releases.

Finding the favorite channels in the document text instead of parsing it
was tried and dropped: one pass over the `"id":` and `"url":` keys of
`playlist.items` with a fallback to the parse took 61 ms against 77 ms at
100,000 channels and was slower than the parse at 10,000 (7.8 against
6.4 ms). The larger cost left in this area is every other M3U metadata
change (hidden groups, history removal, favorites edited outside the
channel list, playlist settings): `PlaylistsService` read the whole
document into the renderer and wrote it back (next section).

`IPTVNATOR_DISABLE_PLAYLIST_PAYLOAD_TABLE=1` at Electron launch keeps new
documents in the row and skips the move; documents already moved stay
readable. Remove within two releases.

## M3U document fields without the channels (Electron)

A settings, favorites, history or custom order change of an M3U playlist used
to read the whole document into the renderer, change one field and write all
of it back. `PlaylistsService.openForMetaWrite` now asks the worker for the
document without `playlist.items` (`DB_GET_M3U_DOCUMENT_META`), applies the
same renderer logic as before (`mergePlaylistMeta`, `mutateFavoritePlaylist`,
`mutatePlaylistHistory`) and saves the result with
`DB_SAVE_M3U_DOCUMENT_META`, which updates the row's columns and the
playlist's row in `playlist_document_meta`
(`playlist-document-meta-table.ts`). It is used by `updatePlaylistMeta`,
`transformPlaylistFavorites`, `updatePlaylistPositions` and the history
remove/clear/add fallback. A drag on the Sources page sends only the sources
whose position changes (a missing one counts as changed), which is the only
saving for Xtream and Stalker sources, the PWA and the self-hosted server.

- A `playlist_document_meta` row supersedes every field of the document in
  `playlist_payloads` except the channels; `parseAppPlaylist(row, meta)`
  merges them, and `selectPlaylistRows` and the standalone source reader
  pass the row to it. Column-backed fields keep their existing precedence.
- A write of the document itself (import, refresh, restore, a previous
  release) makes it current again: triggers on `playlist_payloads` delete
  the fields row, and a document found in the `playlists.payload` column is
  read without it and clears it at the next startup move.
- Both operations answer `null` for anything they do not cover (another
  source type, a missing playlist, a document still in the row); the
  service then uses the whole-document path, as it does on the self-hosted
  server, in the PWA and while a favorites or history sync projection is
  the authority (those resolve entries against the channels).
- A playlist read this way has no `playlist.items`. `save` from
  `openForMetaWrite` is the only way to persist it;
  `persistPlaylistMutation` throws on a document whose `playlist` has no
  channel list, so it cannot overwrite the stored channels.

One change, read plus write in the worker with a structured clone in each
direction (a local harness, 2026-12-10, Electron as Node, 10-core Mac):

| Channels | Whole document | Without channels | Crossing IPC, each way | WAL growth |
| --- | --- | --- | --- | --- |
| 1,000 | 4.2 ms | 0.39 ms | 0.5 MB -> 460 B | 0.6 MB -> 58 KB |
| 10,000 | 42.7 ms | 0.44 ms | 5.3 MB -> 462 B | 5.7 MB -> 58 KB |
| 100,000 | 445.6 ms | 0.39 ms | 53.8 MB -> 463 B | 57.7 MB -> 58 KB |

The first such change after a whole-document write parses the stored
document once in the worker to derive the fields (69 ms for 100,000
channels); nothing crosses IPC for it.

`IPTVNATOR_DISABLE_COMPACT_M3U_METADATA=1` at Electron launch sends these
changes through the whole-document path again; fields already saved stay in
effect. Remove within two releases.

## M3U favorites without the other channels (Electron)

The Favorites page read the whole document of every M3U playlist that has a
favorite, only to show those few channels.
`UnifiedFavoritesDataService.extractM3uFavorites` now asks for an
`M3uFavoritesDocument` (`DB_GET_M3U_FAVORITES_DOCUMENT`, through
`PlaylistsService.getM3uFavoritesDocument`): the stored favorites and the
channels they can stand for, in document order. The page resolves it with the
same code as a whole playlist, so order, positions, repeated URLs and missing
favorites cannot differ. Never save this document: it lacks the other
channels.

The whole playlist is read as before when

- favorites are shared or belong to a profile (`FAVORITES_PLAYLIST_BRIDGE`
  `active()`, checked before and after the read), because their projection
  needs every channel;
- the caller must fail loudly (`getPlaylistFavoritesForMembership`);
- the storage is not the desktop database, or the read fails or answers
  `null`.

Click on Favorites to the first five rows, one playlist with five favorites
(cloud VM, median of ten, two alternating rounds; the worker still parses the
document, so the time keeps growing with the playlist):

| Channels | IPC answer | Favorites shown | Longest page pause |
| --- | --- | --- | --- |
| 1,000 | 559 KB -> 3 KB | 85 / 110 -> 82 / 95 ms | 32 / 35 -> 32 / 36 ms |
| 10,000 | 5.7 MB -> 3 KB | 153 / 178 -> 94 / 104 ms | 41 / 51 -> 33 / 35 ms |
| 50,000 | 28.7 MB -> 3 KB | 451 / 405 -> 233 / 216 ms | 127 / 99 -> 41 / 36 ms |
| 100,000 | 57.4 MB -> 3 KB | 880 / 748 -> 413 / 411 ms | 301 / 226 -> 27 / 43 ms |

`localStorage['iptvnator.m3uFavoritesRead'] = 'off'` reads the whole playlist
again. Remove within two releases.

## M3U document read in two parts (Electron)

Opening a large M3U source used to wait for copies, not for the database.
`DB_GET_APP_PLAYLIST` built the playlist object in the worker, and that
object was then copied channel by channel three times: by the structured
clone from the worker to the main process, by the one from the main process
to the window, and by the context bridge between the preload and the page.
At 100,000 channels (cloud VM, click on the source to the first channel
row) the read and the JSON parse took about 0.3 s of 2.8 s, the two clones
about 0.55 s each and the bridge copy 1.2 to 1.6 s. A string crosses the
same three boundaries in tens of milliseconds, and `JSON.parse` of the
whole document in the page takes about 0.2 s.

The page therefore asks for the playlist in two parts
(`AppPlaylistSplitRead`, `libs/shared/interfaces/src/lib/app-playlist-split-read.ts`):

- `playlist`: what `DB_GET_APP_PLAYLIST` answers otherwise, with an empty
  `playlist.items`. The worker builds it with the same `parseAppPlaylist`
  from the same row and `playlist_document_meta` row, so column and fields
  precedence are unchanged (`getAppPlaylistSplit`,
  `playlist-split-read.operations.ts`). SQLite hands it the document with
  the channels replaced by `[]`
  (`json_replace(payload, '$.playlist.items', json('[]'))`), which keeps
  `items` at its place among the keys.
- `document`: the stored document as text. `readAppPlaylist` parses it once
  in the page and puts its `playlist.items` into `playlist`. The joined
  object equals the whole read key for key.
- `channels`: how many channels SQLite counted in the document
  (`json_array_length`). The page compares it with what it parsed.

It is the same bridge method, IPC channel and worker operation with one
more argument (`dbGetAppPlaylist(id, operationId, { split: true })`), so
traces, the preload performance markers and the benchmark inventories keyed
on those names cover both forms, and the worker reports the same
`sqlite.read` and `deserialize.playlist` phases with the same channel
count.

- Callers do not pass the argument themselves.
  `PlaylistStorageBackend.localDocumentStore()` returns the bridge with
  `dbGetAppPlaylist` replaced by the two-part read
  (`withPlaylistTextTransfer`, `playlist-text-transfer-store.ts`), so
  `PlaylistsService`, `SyncedPlaylistStore` and every other reader of the
  document store get it; `StreamResolverService`, which has no store, wraps
  the bridge with `withPlaylistTextTransfer` itself. A new reader of
  `window.electron.dbGetAppPlaylist` must go through one of the two; a
  direct call still works and gets the whole object the slow way.
- The page-side join (`readAppPlaylist`) is not startup code. The store
  imports it on demand (`playlist-text-transfer-join.ts`) with the first
  playlist read or save, so it stays out of `launch/renderer.initialBytes`.
  Do not import `readAppPlaylist` statically from code that loads with the
  app.
- `document` and `channels` are `null`, and `playlist` is the whole read,
  for everything the split does not cover: an Xtream or Stalker row (no
  `playlist.items`), a document that is not valid JSON, or one whose
  `playlist.items` is not an array. If the page cannot join the parts, or
  counts other channels than SQLite did, it reads the playlist whole.
- The guards and both results are one SQL expression under a single
  `json_valid`: SQLite parses the 57 MB text once for the functions under
  it and once more for every further `json_valid` of the same text.
- A debug trace reports `document` by its length only
  (`summarizeForTrace`). The depth limit keeps channels of a playlist
  object out of a trace; the head of the text would not.
- The self-hosted server and the PWA are unchanged. The write path
  (`DB_UPSERT_APP_PLAYLIST`) has its own text form, described in the next
  section.

Click on the source row to the first channel row, one build with the kill
switch set and unset in alternating rounds (cloud VM, median of five; the
VM is four to five times slower than an Apple Silicon Mac):

| Channels | Whole read | Two parts | Main-process handler | Main process RSS growth |
| --- | --- | --- | --- | --- |
| 10,000 | 365 ms | 222 ms | 87 -> 40 ms | 22 -> 17 MB |
| 50,000 | 1,497 ms | 443 ms | 480 -> 173 ms | 130 -> 89 MB |
| 100,000 | 3,258 ms | 693 ms | 1,066 -> 302 ms | 260 -> 173 MB |

What is left at 100,000 channels: about 0.1 s to read the text, 0.15 s for
SQLite to cut the channels out, 0.1 s to hand the text over and 0.3 s in
the page to parse it and render the first rows.

`IPTVNATOR_DISABLE_PLAYLIST_SPLIT_READ=1` at Electron launch makes the
bridge stop offering the two-part read (`splitPlaylistReadEnabled`), and
every reader gets the whole object again. Remove within two releases.

## Starting an M3U channel from Favorites or Recently viewed

A live row of these lists already carries its channel (`m3uChannel`, with its
own request headers and DRM data) and `m3uUpdateDate`, the `updateDate` of the
stored playlist it was read from (`null`: never refreshed).
`M3uRowSourceService` (`m3u-row-source.service.ts` in
`portal/shared/data-access`) lets `StreamResolverService` start that channel
without `getPlaylistById`; the playlist's User-Agent, Referrer and Origin come
from its store entity. The whole playlist is read as before when any of these
does not hold:

- the row has both fields and the playlist is in the store;
- the store's `updateDate` equals the row's;
- `PlaylistStorageBackend.kind()` is `electron`. A browser database can be
  refreshed by another tab and a shared source by another device, and a shared
  source replaces channels without a new `updateDate`.

So every path that replaces the channels of a stored playlist must change its
`updateDate`: the canonical refresh merge and a backup restored onto an
existing source do. A published refresh that is already saved keeps its stored
date in the store (`publishedUpdateDate`); one that is still being saved is
dated now, which matches no stored row. A playlist that lists one URL twice
plays the entry the row shows; the whole read took the first one.

A channel tried out from Sports takes the same way.
`MiniPlayerChannelService` reads the playlist once, to find the channel and
check its group against the parental lock, and hands the found row on with that
playlist's `updateDate`, so the resolver does not read it a second time.

`localStorage['iptvnator.m3uRowSource'] = 'off'` always reads the playlist
(remove by 0.29.0).

## M3U document save as text (Electron)

Saving a large M3U playlist waited for the same copies in the other
direction. `dbUpsertAppPlaylist` handed the playlist object to the context
bridge, which copied it channel by channel into the preload; the structured
clone then copied it to the main process and once more to the worker. It is
every whole-document write: the import of a file or a URL, a URL refresh
and any change that goes through `PlaylistsService`. The window does the
first two copies itself, so it stood still for most of the wait.

The page therefore sends the playlist as text (`AppPlaylistTextWrite`,
`libs/shared/interfaces/src/lib/app-playlist-text-write.ts`) in place of
the object:

- `_id`: the playlist id. It stays at the top level because the preload
  performance markers and the request identity captures of the benchmarks
  read it from the first argument of the save.
- `document`: `JSON.stringify(playlist)`, made once in the page.
- `channels`: how many channels the page counted in
  `playlist.playlist.items` (0 for a playlist without a channel list).

It is the same bridge method, IPC channel and worker operation, so traces,
the preload performance markers and the benchmark inventories keyed on
those names cover both forms. The worker (`upsertAppPlaylistWrite`,
`playlist-text-write.operations.ts`) parses the text and hands the object
to the unchanged `upsertAppPlaylist`, so the row codec, the conflict
update, the search index and the `serialize.playlist` and `sqlite.write`
phases are those of an object save.

- Callers do not build the text themselves. The store that
  `PlaylistStorageBackend.localDocumentStore()` returns
  (`withPlaylistTextTransfer`) has `dbUpsertAppPlaylist` replaced by
  `writeAppPlaylist`, so the import, the refresh, `SyncedPlaylistStore` and
  every other writer of the document store get it. It covers every playlist
  kind; an Xtream or Stalker row is a small text. A direct call of
  `window.electron.dbUpsertAppPlaylist` with an object still works and is
  copied the slow way.
- The worker writes nothing from a text it cannot take as that playlist:
  text that is not JSON or not an object, another `_id` inside than
  outside, or another number of channels than the page counted. It answers
  `{ success: false, textRejected: true }`, and `writeAppPlaylist` then
  sends the object. A write that fails rejects the call as before and is
  not sent twice.
- A playlist without a string `_id`, or one `JSON.stringify` cannot turn
  into text, is sent as the object.
- The page-side helper (`writeAppPlaylist`) is not startup code. The store
  imports it on demand together with the two-part read
  (`playlist-text-transfer-join.ts`). Do not import it statically from code
  that loads with the app.
- A debug trace reports `document` by its length only
  (`summarizeForTrace`), for the save as for the read.
- The worker parses the text and `buildPlaylistRow` turns the object into
  text again (about 0.15 s of the handler at 100,000 channels on the cloud
  VM). That keeps one write path for both forms; storing the received text
  as it is would need the codec to accept text.
- The self-hosted server, the PWA and the batch write of the migrations
  (`DB_UPSERT_APP_PLAYLISTS`) are unchanged.

`dbUpsertAppPlaylist` called from the page with the stored playlist, one
build with both forms in alternating rounds (cloud VM, median of five; the
text column includes `JSON.stringify` in the page):

| Channels | As an object | As text | Main-process handler | Until the preload has the answer |
| --- | --- | --- | --- | --- |
| 10,000 | 240 ms | 77 ms | 78 -> 57 ms | 143 -> 65 ms |
| 50,000 | 1,531 ms | 414 ms | 427 -> 294 ms | 797 -> 339 ms |
| 100,000 | 3,088 ms | 722 ms | 905 -> 524 ms | 1,641 -> 605 ms |

What is left at 100,000 channels: about 0.12 s in the page for
`JSON.stringify`, 0.08 s to hand the text over and 0.52 s in the
main-process handler, which is the worker's parse, row and write.

The app's own import of a file with as many channels, from choosing the
file to the first channel row, one run each with the kill switch set and
unset:

| Channels | Object save | Text save | The save inside it (preload) | Main process RSS growth |
| --- | --- | --- | --- | --- |
| 10,000 | 1,439 ms | 1,286 ms | 146 -> 84 ms | 42 -> 32 MB |
| 50,000 | 3,304 ms | 2,610 ms | 986 -> 475 ms | 223 -> 181 MB |
| 100,000 | 5,447 ms | 3,662 ms | 1,760 -> 954 ms | 472 -> 388 MB |

`IPTVNATOR_DISABLE_PLAYLIST_TEXT_WRITE=1` at Electron launch makes the
bridge stop offering the text form (`textPlaylistWriteEnabled`), and every
writer sends the object again. Remove within two releases.

## M3U channel search index (Electron)

Global search used to parse the document of every M3U playlist whose text
contained the term, on every search and every further page. It now reads a
channel index next to the documents, which stay the source of truth.

Selection uses the raw group key before ranking or limiting results. Indexes
created before the raw group field was added use the document fallback until
the index is rebuilt. The normalized title remains a search field only.

- `m3u_search_fts` (FTS5, trigram) holds one row per channel: name,
  `tvg.name` and group title folded by `normalizeSearchMatchText`, and the
  channel as search returns it (no `raw`). A playlist's rows are one
  contiguous rowid range, recorded in `m3u_search_index` with a state
  (`m3u-search-index-table.ts` in the shared database library).
- `searchM3uChannels` (`m3u-search-index.operations.ts`) answers in one SQL
  statement: channels of playlists with a ready index, plus every other
  M3U playlist with its document when the document prefilter matches.
  Those are scored from the document as before. Both go through
  `scoreSearchTextMatch` and keep the first 5,000 matches in playlist
  (name, id) and channel order, so ranking and paging are unchanged.
- The index query can only return too much: a match needs every folded
  token of the term inside one field, and the trigram query asks for the
  tokens of three characters or more anywhere in the row. A term with
  shorter tokens only uses LIKE on the same fields. Because the index is
  folded, a term without accents now finds an accented name ("eclair" finds
  "Éclair"), which the scorer always accepted but the document prefilter
  (ASCII-only LIKE) did not let through. A playlist read from its document
  still has that limit.
- Triggers on `playlist_payloads` mark a playlist's range stale on every
  insert, update of the document and delete, including by a release that
  does not know the index. A document in the `playlists.payload` column is
  never read from the index. Hidden groups come from
  `playlist_document_meta` when present, otherwise from the copy taken at
  build time.
- The database worker builds in the background
  (`workers/m3u-search-index-build.ts`, `M3uSearchIndexBuilder`): a
  playlist document write or a search that met an unindexed playlist
  signals it, and two seconds after the last signal it removes stale
  ranges and indexes playlists in steps of 5,000 channels, answering
  requests between steps. Deleting a playlist signals it too, so the
  removed playlist's channels do not stay in the index. A playlist is `Building` from before its
  document is read; a write in between flips it to stale and the build
  starts over. Nothing runs at startup: after an update the first search
  reads documents and starts the build.

Measured with `journeys-search-large` (40 M3U playlists, 192,000 channels,
next to the large Xtream catalogs; medians of five, 10-core Mac,
2026-12-10), same build with and without the kill switch:

| | Documents | Index |
| --- | ---: | ---: |
| `dbGlobalSearch` duration | 353 ms | 11 ms |
| Last key to results settled (includes the 300 ms debounce) | 718 ms | 383 ms |

In the worker alone, on 13 playlists with 300,000 channels (one search,
first page; the second page costs the same):

| Term | Documents | Index |
| --- | ---: | ---: |
| Common word | 511 ms | 16 ms |
| Two words | 650 ms | 31 ms |
| One channel | 241 ms | 0.8 ms |
| No match | 176 ms | 0.1 ms |
| Two characters | 545 ms | 48 ms |
| Group title and a short number | 630 ms | 199 ms |

Building those 300,000 channels took 1.8 s in 74 steps (median 27 ms,
longest 85 ms: parsing the 100,000-channel document) and added 179 MB to a
171 MB database. The last row is the remaining cost: a term whose only
long token is in every row ("group") is scored row by row until 5,000
match.

`IPTVNATOR_DISABLE_M3U_SEARCH_INDEX=1` at Electron launch reads every
playlist from its document and builds nothing. Remove within two releases.

## Playlist Refresh And Startup Auto-Update (Electron)

Catalog reads through `PlaylistsService.getPlaylist()` join the per-playlist
mutation queue. An explicit refresh from `PlaylistRefreshActionService` saves
the refreshed playlist first and then publishes the saved row with
`persist: false`, so its success means the channels are stored and a write
failure is reported; other refresh paths publish before persistence finishes,
and opening the route in that interval must read after the queued save rather
than overwrite the refreshed channels with an older SQLite/IndexedDB snapshot.
Mutation-internal reads use `getPlaylistById()` directly to avoid queue re-entry.
Failed writes release the queue, and other playlist IDs remain independent.

Refresh results retain the URL/file path and effective User-Agent used for the
download, including an explicitly absent agent. A result captured before those
connection fields changed is discarded in both the reducer and canonical
refresh merge. Refresh owns parsed content, rather than source definitions:
the latest connection/name and, for shared sources, accepted baseline/revision
survive. Manual and batch effects publish the canonical saved row and use its
EPG inputs, so a late response cannot PATCH an old NAS definition or republish
obsolete channels. The canonical refresh merge loads lazily from
`libs/services/src/lib/playlist-refresh-merge.ts`.

Favorites and history name a channel by its address. When a refresh no longer
lists a saved address, the merge moves the entry to the channel's new address
(`m3uAddressCarrier`): the channel that had the old address is looked up by
name and group, then by guide id, and the entry moves only when exactly one
refreshed address answers. A history entry without a saved channel uses its
own title, group and guide id. An entry with no such match keeps its address
and matches again if the provider restores it. The favorite reference used by
sync and by favorite folders is a hash of the address and is not rewritten, so
a moved favorite has no folder and counts as a new one for sync.

Two paths re-download an M3U playlist from its original source:

- **Explicit refresh** — `PLAYLIST_REFRESH` runs in `playlist-refresh.worker.ts`, reports
  progress through `PLAYLIST_REFRESH_EVENT`, and is cancellable via
  `PLAYLIST_CANCEL_REFRESH`. Cancellation is owned by the main process: it first
  sends the cooperative cancel message, then terminates the one-shot worker
  without waiting for its event loop. The cancel IPC resolves only after the
  worker has stopped, the correlated `cancelled` event has been emitted with the
  last known phase, and a structured cancellation result is ready. That result
  crosses both Electron IPC and the context bridge unchanged;
  `PlaylistRefreshService` converts it into a renderer-local `AbortError`.
  Relying on an error created in main or preload would lose its `name` at one of
  those serialization boundaries. A cancelled refresh must not update the
  renderer store or reach SQLite.
  The parsed playlist comes back as text (`PlaylistRefreshTextResult`,
  `libs/shared/interfaces/src/lib/playlist-refresh-text.ts`) instead of an
  object that is copied channel by channel from the worker to main, to the
  preload and to the page; see
  [Refresh result as text](#refresh-result-as-text).
- **Startup auto-update** — after `loadPlaylistsSuccess`, `AppComponent` sends
  `AUTO_UPDATE_PLAYLISTS` for every playlist with `autoRefresh === true`. The main
  process fulfils it in `playlist-auto-update.ts` on top of `playlist-source.ts`.

Both paths bound inactivity at each HTTP hop. A host that accepts the connection
and goes silent could otherwise leave the download pending forever (issue #931).

- URL imports and manual refreshes use the 120-second `PLAYLIST_FETCH_TIMEOUT_MS`
  from `playlist-source.ts`. Some Xtream panels generate the M3U on demand and
  take about a minute to send the first byte.
- Startup auto-update uses a 30-second idle timeout per hop. Manual refresh and
  removal are unavailable for the selected sources until the whole batch settles.
  Source synchronization uses the same timeout when it downloads a URL playlist.
- Auto-update refreshes at most `AUTO_UPDATE_CONCURRENCY` (3) playlists at a time.
  Sequential refreshes let one slow host delay every remaining playlist; an unbounded
  fan-out would download and parse arbitrarily many large M3U files in the main
  process at once.
- Each playlist's failure is isolated and logged; the successful ones are still
  returned, in the order they were requested. Playlists with neither a URL nor a file
  path are skipped with a warning.
- `preserveAutoUpdatedPlaylistFields()` re-applies the user-owned fields (`_id`,
  `autoRefresh`, `favorites`, `userAgent`) onto the freshly parsed playlist.
- Playlist URLs frequently carry Xtream-style `username`/`password` query parameters,
  so refresh logging goes through `redactSensitiveData()` from
  `@iptvnator/shared/logging`.

### Refresh Result As Text

`PlaylistRefreshService` sets `textResult` on the refresh payload while the
bridge has `textPlaylistRefreshEnabled`. It is the same bridge method and IPC
channel; a worker that does not know the field answers with the object, and
the page accepts both forms.

- The worker answers `{ document }`, `JSON.stringify` of the playlist it
  would have posted. If that throws (a string over the engine's limit), it
  posts the object.
- The envelope has no `type` field, which marks a cancelled refresh; a
  cancelled result is never text. The key must stay `document`, because a
  debug trace reports that key by its length only, and any other key would
  log the head of the text, which can hold credentials.
- The page parses the text in `PlaylistRefreshService`, before it adds the
  request's `userAgent`: JSON drops a key that is `undefined`, and the merge
  needs it to be present. Never parse in the preload, which would bring the
  bridge copy back.
- Text the page cannot read fails the refresh like any other error, with a
  message that does not quote the text. It is not downloaded again.
- Startup auto-update, URL import and file import still answer with objects.
  Auto-update relies on an explicit `userAgent: undefined` in its result.

`refreshPlaylist` called from the page on a local file, one production build
with both forms alternating (cloud VM, median of five each). The time runs
from the call to a usable object and includes reading and parsing the M3U
file; the window's longest pause is the longest gap of a 4 ms timer in the
page:

| Channels | As an object | As text | Longest pause of the window |
| --- | --- | --- | --- |
| 10,000 | 404 ms | 226 ms | 122 -> 23 ms |
| 100,000 | 3,700 ms | 1,135 ms | 1,822 -> 261 ms |

`IPTVNATOR_DISABLE_PLAYLIST_TEXT_REFRESH=1` at Electron launch makes the
bridge stop offering the text form, and the refresh answers with the object
again. Remove within two releases.

### Refresh Cancellation Performance Regression

The Electron E2E project includes a deterministic 100,000-channel cancellation
benchmark. It uses only a loopback synthetic M3U server, performs one warm-up,
five measured runs, and one diagnostic run, and writes summaries plus raw
profiles below the gitignored `dist/performance/` directory:

```bash
perf_output="$PWD/dist/performance/$(date -u +%Y%m%dT%H%M%SZ)-m3u-refresh-cancel"
IPTVNATOR_PERF_OUTPUT_DIR="$perf_output" \
IPTVNATOR_PERF_VARIANT=after \
pnpm nx run electron-backend-e2e:benchmark-m3u-refresh-cancellation
```

The output path must be an absolute, previously unused descendant of
`dist/performance/`. A formal run fails on a dirty worktree and records the
commit, source-state hash, OS/architecture, Node, Electron, and fixture identity
in its manifest. Commit the harness first and capture `baseline` from that clean
commit; commit the production change separately, rebuild, and capture `after`
with the same harness and machine. Set `IPTVNATOR_PERF_SMOKE=1` for one measured
run during harness development; smoke runs may be dirty and must not support
before/after claims.

The target reserves and verifies CDP port 9222, freezes renderer long-task,
frame-gap, and heartbeat probes before forced post-GC heap collection, and
builds the Electron main process, renderer, and workers with optimized,
source-mapped performance configurations before enabling opt-in worker
profiling. Renderer RSS is scoped to the Playwright page's exact
`BrowserWindow` and `webContents`: every sample matches `getOSProcessId()` to
one exact `app.getAppMetrics()` PID and creation time, while responsive and
unresponsive events come only from that window. Identity changes, missing or
ambiguous process metrics, and invalid working-set values fail closed with a
raw reason and nullable RSS; summaries exclude unavailable RSS instead of
reporting zero. Formal runs also list every invalid measured capture under
`summary.validity.rendererRss` and fail after persisting the raw summary unless
all measured iterations contribute one valid exact-window RSS value. Each
worker response retains a raw
request-scoped record containing request/operation identity, received/work/flush
timestamps, thread CPU, event-loop utilization, event-loop delay, and fixed
unavailability or invalid reasons. Missing or malformed profiling metadata
still produces an outcome with its request identity, nullable metrics, and a
fixed capture-unavailable reason. A worker terminated before it can flush the
capture reports the metric as unavailable rather than zero.

Database-worker post-GC heap is not inferred from a heap snapshot. The harness
selects exactly one current-generation database worker independently of its
sampling timer, waits for any in-flight sample plus one final sample, stops the
worker CPU profile, sends an explicit-GC one-shot probe over a transferred
`MessagePort`, and takes an optional diagnostic snapshot only afterward.
Capture stop first closes a synchronous request cutoff and stops the main CPU
profile, so worker profile writes and heap snapshots cannot appear as
application stacks in `main.cpuprofile`. A database request observed after that
cutoff cannot restart worker sampling or profiling; it records
`database-worker-activity-after-cutoff` and invalidates the post-GC value.
Worker artifacts include a stable isolate ordinal in their filename so an
invalid multiple-worker capture cannot overwrite another isolate's profile.
The raw heap and unavailability reason form a strict XOR; playlist workers
terminated during cancellation report `worker-force-terminated-before-gc`
instead of a snapshot-derived heap. Warm-up and measured cancellation invoke
the real worker termination before best-effort finalization so profiling cannot
delay headline acknowledgement metrics. The separate diagnostic iteration
stops its CPU profile before termination; its timings are excluded from
headline distributions. That pre-termination drain is bounded; timeout
invalidates the profile and worker termination still proceeds. Late
termination completions are generation-gated so they cannot mutate a reused
record or append timeline events after an atomic capture rollover. The
benchmark fails closed unless the diagnostic iteration observed cancellation,
its profile is inside the iteration directory and parses with non-empty nodes
and samples, and the dying worker has no heap snapshot.

Headline worker memory distributions include every matching isolate and
exclude only nullable unavailable values. This aggregation is not used as a
validity shortcut. Runs that reach database persistence must independently
contain exactly one database worker with a coherent numeric post-GC heap.
Parsing cancellation happens before the renderer dispatches persistence, so a
run with no database request is explicitly `N/A:
operation-cancelled-before-database-phase`, not a missing capture. Any database
activity in a run that observed the cancellation effect is unrelated
contamination and invalidates the run. Duplicate, busy, late, timed-out, or
malformed captures are listed under
`summary.validity.databaseWorkerPostGc` and invalidate the benchmark. The
benchmark writes `manifest.json` and `summary.json` first, then fails the formal
run so the raw evidence remains available without supporting a before/after
claim. A formal cancellation run also requires the cancellation effect in every
measured iteration. Database-worker values are comparable only when every
measured iteration reaches that phase and has one valid capture.

Seed setup runs inside its own capture generation. The harness requires an
observed seed database request, a completed playlist upsert, and no pending
request, then persists that generation as `seed-main-capture.json`. Main
capture finalization validates one idle database worker with a coherent
explicit-GC result and atomically rolls the clean cutoff into the measured
generation before yielding. A request before rollover remains late and rejects
the transition; a request after rollover belongs to the measured generation.
This prevents seed writes or an unobserved stop/start gap from crossing into
measured main RSS, worker peaks, or profiles; generation selection also
excludes the seed worker record. Since the production M3U database payload
deliberately omits the refresh operation ID, the benchmark correlates only a
valid preload `start` marker to the exact database operation and playlist. A
missing or ambiguous marker leaves the raw operation ID `null` with a fixed
reason; it does not infer identity from timing alone.

Headline worker fields named `*WorkerRequest*` are distributions of individual
request metrics. In particular, request p95/p99 distributions are not presented
as an operation-wide or process-wide percentile, and database request
percentiles are never collapsed with `Math.max`. Diagnostic CPU profiles, heap
snapshots, and Chromium traces are excluded from the five-run headline
distributions.

### Reporting The Auto-Update Result

Because auto-update isolates failures, it must also report them — otherwise a
dropped playlist is indistinguishable from a successful refresh. `autoUpdatePlaylists()`
returns `AutoUpdatePlaylistsResult`
(`libs/shared/interfaces/src/lib/playlist-auto-update.interface.ts`): the refreshed
`playlists` plus one `outcome` per requested playlist, in request order.

| Outcome status | Meaning                                                                         |
| -------------- | ------------------------------------------------------------------------------- |
| `updated`      | Source fetched/read and parsed; playlist is in `playlists`                      |
| `failed`       | Source unreachable, unreadable or unparsable                                    |
| `skipped`      | Playlist has neither a URL nor a file path, so there is nothing to refresh from |

`ElectronService` dispatches `updateManyPlaylists` with the refreshed playlists only,
logs the titles of unresolved playlists, then derives the snackbar from those outcomes
(`apps/web/src/app/services/auto-update-playlists-feedback.ts`):
`AUTO_REFRESH_UPDATE_SUCCESS` when everything updated,
`AUTO_REFRESH_UPDATE_PARTIAL` / `AUTO_REFRESH_UPDATE_FAILED` (error styling,
dismissable) when some or all playlists failed, and `AUTO_REFRESH_UPDATE_SKIPPED` when
the only unrefreshed playlists lacked a source. A batch that both failed and skipped
uses `AUTO_REFRESH_UPDATE_PARTIAL_WITH_SKIPPED`, because the plain partial message names
only `updated`/`total`/`failed` and would leave the skipped playlists as an unexplained
remainder. Every count the user sees must reconcile with `total`, and success is never
reported unconditionally — a silently dropped playlist used to look like a successful
refresh.
`playlist-auto-refresh.e2e.ts` guards this by restarting the app against a killed
playlist server.

## State Management (libs/m3u-state/)

### State Structure

```typescript
// libs/m3u-state/src/lib/state.ts
interface PlaylistState {
    active: Channel | undefined; // Active channel being played
    activePlaybackUrl: string | null;
    activeEpgProgram: EpgProgram | undefined;
    currentEpgProgram: EpgProgram | undefined;
    epgAvailable: boolean;
    channelsLoading: boolean; // Route still resolving channel data
    channels: Channel[]; // All channels from current playlist
    playlists: PlaylistMetaState; // Playlist metadata (entity adapter)
}

// libs/m3u-state/src/lib/playlists.state.ts
interface PlaylistMetaState extends EntityState<PlaylistMeta> {
    selectedId: string;
    allPlaylistsLoaded: boolean;
    selectedFilters: string[]; // 'm3u' | 'xtream' | 'stalker'
}
```

`PlaylistMeta` is the persisted playlist-facing subset of the playlist entity.
For M3U playlists it now also carries `hiddenGroupTitles?: string[]`, which is
used by the groups view to remember which group titles the user has hidden.

### Actions

| Action Group         | Actions                                                                                | Purpose                        |
| -------------------- | -------------------------------------------------------------------------------------- | ------------------------------ |
| **PlaylistActions**  | `loadPlaylists`, `addPlaylist`, `removePlaylist`, `parsePlaylist`, `setActivePlaylist` | Playlist CRUD                  |
| **ChannelActions**   | `setChannels`, `setActiveChannel`, `setAdjacentChannelAsActive`                        | Channel selection & navigation |
| **EpgActions**       | `setActiveEpgProgram`, `setCurrentEpgProgram`, `setEpgAvailableFlag`                   | EPG state                      |
| **FavoritesActions** | `updateFavorites`, `setFavorites`, `hydrateFavorites`                                  | Favorites management           |
| **FilterActions**    | `setSelectedFilters`                                                                   | Playlist type filtering        |

### Key Selectors

```typescript
// Channel selectors
selectActive; // Current playing channel
selectChannelsLoading; // Channel list loading flag
selectChannels; // All channels array
selectFavorites; // Favorite channel URLs

// Playlist selectors
selectAllPlaylistsMeta; // All playlists
selectActivePlaylistId; // Selected playlist ID
selectActivePlaylist; // Active playlist object

// EPG selectors
selectIsEpgAvailable; // EPG data available flag
selectCurrentEpgProgram; // Current playing program
```

## Channel List Container

**Location**: `libs/ui/components/src/lib/channel-list-container/`

### Component Architecture

```
channel-list-container/
├── channel-list-container.component.ts   # Parent - shared state coordinator
├── channel-list-container.component.html
├── channel-list-container.component.scss
│
├── all-channels-view/                     # Virtual scroll + debounced search
│   ├── all-channels-view.component.ts
│   ├── all-channels-view.component.html
│   └── all-channels-view.component.scss
│
├── groups-view/                           # Expansion panels + infinite scroll
│   ├── groups-view.component.ts
│   ├── groups-view.component.html
│   └── groups-view.component.scss
│
├── favorites-view/                        # Drag-drop reordering
│   ├── favorites-view.component.ts
│   ├── favorites-view.component.html
│   └── favorites-view.component.scss
│
├── recent-view/                           # Recently viewed channels
│   ├── recent-view.component.ts
│   ├── recent-view.component.html
│   └── recent-view.component.scss
│
└── channel-list-item/                     # Individual channel display
    ├── channel-list-item.component.ts
    ├── channel-list-item.component.html
    └── channel-list-item.component.scss
```

### Data Flow

```
┌──────────────────────────────────────────────────────────────┐
│              ChannelListContainerComponent                    │
│                      (Parent)                                 │
│  ┌────────────────────────────────────────────────────────┐  │
│  │ Shared State (Signals):                                │  │
│  │  - channelEpgMap: Map<string, EpgProgram>              │  │
│  │  - progressTick: number (30s interval)                 │  │
│  │  - shouldShowEpg: boolean                              │  │
│  │  - favoriteIds: Set<string>                            │  │
│  └────────────────────────────────────────────────────────┘  │
│                           │                                   │
│     ┌─────────────────────┼─────────────────────┐            │
│     ▼                     ▼                     ▼            │
│ ┌─────────┐         ┌──────────┐         ┌───────────┐      │
│ │   All   │         │  Groups  │         │ Favorites │      │
│ │Channels │         │   Tab    │         │    Tab    │      │
│ │  Tab    │         │          │         │           │      │
│ └────┬────┘         └────┬─────┘         └─────┬─────┘      │
│      │                   │                     │             │
│      └───────────────────┴─────────────────────┘             │
│                          │                                   │
│                          ▼                                   │
│              (channelSelected) output                        │
│                          │                                   │
└──────────────────────────┼───────────────────────────────────┘
                           ▼
                    Store Dispatch
              ChannelActions.setActiveChannel
```

### Loading States

- `M3uWorkspaceRouteSession` owns route-driven channel loading for the player/sidebar routes: `all` and `groups`.
- All M3U routes share one session, provided on the pathless parent in `m3u-workspace.routes.ts`. Angular keeps the injector of a route that was left, so a session per route would make every later opening read the whole playlist once per visited route.
- The route session sets `channelsLoading` before `getPlaylist()` resolves and clears it when `ChannelActions.setChannels` lands.
- The visible player sidebar loads its deferred chunk immediately when mounted. It must not wait for an idle callback: a busy Android WebView can keep that callback pending after Settings navigation even when the channels have already loaded.
- The route session dispatches reducer-only `FavoritesActions.hydrateFavorites`
  after that persisted read. Hydration must not use the persistence-bearing
  `setFavorites` action: doing so reads and rewrites the complete M3U payload
  again just to store favorites that already came from SQLite.
- `ChannelListContainerComponent` now renders a dedicated skeleton state while `channelsLoading` is true.
  Its headers and first row share the views' boxes
  (`libs/ui/components/src/lib/styles/_channel-list-layout.scss`), so the list
  does not move when the channels land.
- `ChannelListContainerComponent` no longer clears `channels` on destroy; route/session code is the single owner of shared list lifecycle during navigation.
- The dedicated `/workspace/playlists/:id/favorites` and `/workspace/playlists/:id/recent` collection routes do not drive the shared sidebar channel list; they default to the `playlist` scope so rail links always open the current playlist view, not the last persisted global scope.
- M3U favorites and recent collection rows preserve their full `Channel` payload on unified live items so the shared live list can open the read-only channel details context menu without reconstructing partial channel data.
- The channel menu offers the same two read-only actions for every source type. "Copy stream URL" goes through `ChannelStreamUrlCopier` (`libs/ui/components/src/lib/channel-list-container/channel-stream-url-copier.ts`): an M3U row gives its address, the Xtream list builds it without selecting the channel, the Stalker list asks the portal for a link at that moment (it is short-lived). "Show channel details" opens the same dialog; Xtream and Stalker lists map their row with `toPortalChannelDetails` and open it with `ChannelDetailsDialogComponent.openForPortal`, which leaves out the "not set" line and the dialog's own EPG mapping button, shows an Xtream address with the password masked while the copy button copies it whole, and shows no catch-up row for a portal that does not report its archive. Xtream and Stalker rows in the all-sources Favorites and Recently viewed lists do not have these two actions yet.
- Recent live rows support context-menu removal in the unified all-playlists view; the row-level delete shortcut remains available on playlist-scoped M3U recent rows.
- Empty playlists and empty search results are no longer conflated:
    - loading: skeletons
    - empty source: no channels in the playlist after loading completes
    - empty search: no matches within an already loaded playlist

### Group Visibility Management

- `GroupsViewComponent` owns the M3U-only "Manage groups" action and dialog in
  `libs/ui/components/src/lib/channel-list-container/groups-view/`.
- The groups rail header also owns an inline search toggle that filters the
  currently visible groups without mutating the workspace-level route search
  term used by the broader channel views.
- The dialog lists the full grouped dataset. For linked sources with an
  initialized [category selection](category-selection.md), All and Groups
  apply the active profile's effective choices before searching. Saving a
  linked edit leaves local `hiddenGroupTitles` intact. A pending or failed
  linked read cannot reveal groups from a previous profile.

Local visibility for standalone playlists and uninitialized sections follows
the existing playlist metadata.

- The left rail and channel pane in Groups omit locally hidden titles.
- `ChannelListContainerComponent` reads `hiddenGroupTitles` from the active M3U
  playlist metadata and passes it into the groups view. Saving dialog changes
  dispatches `PlaylistActions.updatePlaylistMeta`.
- Single channels are hidden by `channelVisibility`, see
  [channel visibility](channel-visibility.md). The dialog's "Edit channels"
  opens that editor.
- `PlaylistsService.updatePlaylistMeta()` persists `hiddenGroupTitles` into the
  stored playlist payload, and M3U refresh/update flows preserve the existing
  value when refreshed playlist data omits the field.
- Electron loads the playlist store from `DB_GET_APP_PLAYLIST_METAS`, which
  reads columns only, so `hiddenGroupTitles` is absent from the store after a
  restart. `M3uWorkspaceRouteSession` copies it from the full playlist read into
  the store (`updatePlaylistMeta` with `persist: false`) before publishing the
  channels, unless the store value changed while that read was queued (#1894).
  A restored or deep-linked route can finish that read before the startup
  inventory, which waits for settings and EPG reconciliation, publishes the
  playlist; the hydration then waits for the entity, since `updateOne` drops an
  update for a missing one. The startup screen keeps the router outlet hidden
  until that inventory is published, and the hydration runs in the same store
  update, so the rail never renders a hidden group. A save's meta write joins
  the per-playlist queue that `getPlaylist()` reads through, so a reopened
  route reads the saved value.
- The groups route keeps the manage action reachable even when every group is
  hidden by separating "playlist has no groups" from "no visible/search-matching
  groups" empty states.

Hidden M3U groups are also excluded from All Channels, the multi-channel EPG
and remote/keyboard/numeric channel switching. Parental locks apply to those
surfaces and to Favorites/Recent; hiding alone leaves Favorites/Recent intact.
The guide falls back to All while its selected group is unavailable and restores
that scope if the group returns before another scope is selected. Removing a
restriction restores eligible channels without reopening the playlist.

### Group Sorting

- M3U groups follow their first occurrence in the playlist by default. Grouping
  uses a `Map` so integer-only titles retain that order too.
- The groups rail supports `Playlist Order`, `Name A-Z` and `Name Z-A`, saving
  its choice under `m3u-groups-sort-mode`, independently of channel sorting.
- Manage groups uses the active group sort mode and includes hidden and locked
  groups; sorting does not change visibility or parental restrictions.

### Channel Sorting

- `AllChannelsViewComponent` owns sorting for the all-channels list and
  persists the selected mode under `m3u-all-channels-sort-mode`.
- `GroupsViewComponent` owns sorting for the selected group's channel pane and
  persists the selected mode under `m3u-groups-channel-sort-mode`.
- Both views support three modes: `Playlist Order`, `Name A-Z`, and `Name Z-A`.
  `Playlist Order` is the default and preserves the original channel order from
  the M3U playlist.
- Sorting is applied after the current search filter and before virtual-scroll
  rendering. Playlist order avoids cloning the full list when no search term is
  active.

### Revealing the playing channel

All Channels and Groups expose Show playing channel while the active URL is
eligible in that view. It centers the active row in the sorted virtual list and
focuses the viewport without starting playback again. Groups also restores the
playing group and closes its local group search. A workspace search is cleared
through the route only when it hides the target channel; matching searches stay
intact. Hidden or parentally withheld channels do not become reveal targets.

### ChannelEpgMetadata Pattern

For performance optimization, EPG data is kept in a side-car map instead of
being cloned onto every channel (the older `EnrichedChannel` pattern that
spread-cloned every channel on every ~30 s tick was removed —
`channel-list-container/epg-enrichment.util.ts`):

```typescript
// libs/ui/components/src/lib/channel-list-container/epg-enrichment.util.ts
interface ChannelEpgMetadata {
    epgProgram: EpgProgram | null | undefined;
    progressPercentage: number; // Pre-computed by parent
}
```

The renderer now keeps two lookup maps for M3U collection views:

- `channelEpgMap` for current-program preview data
- `channelIconMap` for XMLTV channel icon fallback data

`channelEpgMap` holds programmes for the rendered rows only, not for the
playlist. Each `app-channel-list-item` registers its `epgLookupKey` in
`VisibleEpgKeys` (`channel-list-container/visible-epg-keys.ts`, provided by the
container) while it exists, so virtual and short non-virtual lists report the
same way. A full refresh (list, EPG scope, offset, programme boundary) asks for
the registered keys and replaces the map; rows that render later are fetched
120 ms after they settle and merged in, and a key the lookup leaves out is
stored as `null` so it is not asked again on every scroll. A map past 2,000
entries sheds rows that are no longer rendered. The trade-off: a row scrolled
into view shows its programme a moment after it appears. `channelIconMap` is
still read for the whole list. Rollback:
`localStorage['m3u-channel-list:epg-visible-rows'] = 'off'` restores the
whole-list lookup (remove within two releases). A view that renders channel
rows must bind `[epgLookupKey]`, or its rows never get a programme.

Logo resolution is runtime-only and follows this rule:

1. playlist `tvg-logo`
2. matched XMLTV `<channel><icon src="...">`
3. generic `live_tv` fallback in the list item component

With the EPG setting `preferEpgChannelLogos` on, 1 and 2 swap
(`pickChannelLogo` in `@iptvnator/epg/data-access`), and the container asks
for icons of every channel instead of only those without `tvg-logo`. The
player timeline logo and the EPG guide dialog follow the same rule. The guide
and Xtream live lists read icons through `EpgChannelLogoService`: it is
handed the ids of the rows on screen, batches the unanswered ones into one
metadata read per microtask, and caches answers (empty included) until the
EPG sources change or an import completes. Guide rows read the late logo
through the optional `EpgGuideSource.channelLogo`, so `channels()` keeps its
identity and loaded programmes stay valid.

EPG lookup keys use the same precedence in both program and icon paths:

1. `tvg-id`
2. `tvg-name`
3. channel name

All four collection tabs (all-channels, groups, favorites, recent) share a single
EPG-enrichment implementation in `channel-list-container/epg-enrichment.util.ts`,
fed the same `channelEpgMap`/`channelIconMap` from the container — there is no
per-tab EPG logic:

- `calculateEpgProgress(program, now?)` — clamped, **rounded** progress in
  `[0, 100]`, guarded against missing/invalid timestamps and zero-length
  programmes (never returns `NaN`).
- `resolveChannelEpgProgram(channel, channelEpgMap)` — the current programme for
  a channel by its lookup key (used by the per-item recent view).
- `buildChannelEpgMetadataMap(channelEpgMap, now?)` — the side-car
  `key → {epgProgram, progressPercentage}` map (used by all-channels/groups/
  favorites). Callers read their `progressTick()` signal first so the computed
  re-runs on the ~30s tick.

### EPG Panel (Timeline & List views)

The programme guide under the player renders in one of **two interchangeable
views**, chosen by the **`epgViewMode`** setting (`'timeline'` default, or
`'list'`; Settings → EPG → _Guide view_):

- **Timeline** — a horizontal **ribbon** (`app-epg-timeline`,
  `libs/ui/epg/src/lib/epg-timeline/`).
- **List** — a vertical, single-day **programme list** (`app-epg-list-view`,
  `libs/ui/epg/src/lib/epg-list-view/`) with a prev/today/next stepper.

Both are shared by all four live surfaces: the M3U video player, the unified live
tab, and the Xtream and Stalker live-stream layouts (replacing the former
vertical `app-epg-list` / `app-epg-view`). `EpgListViewComponent` mirrors
`EpgTimelineComponent`'s input/output contract **1:1**, so hosts bind one
`<app-live-epg-panel [viewMode]="epgPanel.viewMode()" … />`
(`libs/ui/epg/src/lib/live-epg-panel/`) that renders whichever view is chosen
with the same bindings and passes an `[epgToolbarAction]` child through. The
panel's collapsed state, selected day and view mode come from
`createLiveEpgPanelState()` (`libs/portal/shared/ui/src/lib/live-epg-panel/`),
which reads `epgViewMode` from `SettingsStore` (a signal), so flipping the
setting swaps the panel live. The setting flows end-to-end (`Settings.epgViewMode` →
`DEFAULT_SETTINGS` → `SettingsStore`/`StorageMap` → the segmented control in
`settings-epg-section`) and needs no backend change. The control and the
offset below are the EPG page's display rows: they render wherever a guide
exists (`SettingsFormFacade.supportsEpgDisplay`, XMLTV or a portal's own),
including the browser PWA, while the page's XMLTV rows (sources, Xtream
preference, clear data) need the import and data-management bridges.

Both views, and the programme guide, read "today" from their own clock tick
(`epg-today.ts`): a view that shows today follows the new day when the clock
crosses midnight (the list and the timeline emit `selectedDateChange`, so a
host's controlled `selectedDate` follows too); a view the viewer put on
another day stays there. A timeline that follows midnight centres the
ribbon on the new day's current time, including when the on-air programme
started the previous day. After rendering, the list scrolls to the new
on-air row and the multi-channel guide brings its now-line into view.
The timeline's hour ticks are placed by local
wall-clock time, so a daylight-saving day (23 or 25 hours) keeps every label
on its hour; a wall-clock time the day skips has no tick.

### EPG display offset

EPG display times also support a global **`Settings.epgOffsetMinutes`**
correction (Settings → EPG → _EPG time offset_; whole minutes, clamped to ±720,
default 0) for guides whose provider labels programme times with the wrong
timezone. It is **display-only**: parsed XMLTV values, SQLite rows, catch-up
URLs and recording snapshots keep the provider's own times, so changing it
never needs a guide refresh.

The contract lives in `libs/shared/interfaces/src/lib/epg-display-offset.util.ts`
and has two equivalent forms — **display** (`epgDisplayTimeMs`: shift a
programme by `+offset`, then compare with wall-clock now or format it) and
**clock** (`epgProviderClockMs`: express now as `now − offset` and compare with
the raw programme times). Every consumer applies exactly one form per
comparison; applying both doubles the shift.

- **Display form** — everything in `ui/epg` (`getProgramTimeMs` feeds the
  timeline geometry, list rows, date keys, dedup/equality, the collapsed
  header's range and progress) receives the offset as the `offsetMinutes`
  input from each host; `app-channel-list-item`, the dashboard time range and
  the recording detail shift their labels the same way. The programme dialog
  and the programme guide are opened imperatively, so they read
  `SettingsStore.resolvedEpgOffsetMinutes` themselves.
- **Clock form** — every "currently airing" decision, so the row picked as
  "now" is the one the UI renders as "now": the batched
  `GET_CURRENT_PROGRAMS_BATCH` lookup (read on a read-only SQLite worker,
  see [DB worker](sqlite-db-worker.md)) takes an explicit `nowMs`
  (`EpgService` passes its provider clock and tags its 60 s cache with the
  offset; `ChannelListContainerComponent` refetches when the setting changes),
  the channel-list progress bars, `XtreamStore.currentEpgItem`, the Xtream and
  Stalker sidebar previews (re-picked on a change; whenever the offset is
  non-zero the Xtream preview queue and the collection resolver cut their
  window out of the full guide at the provider clock with
  `windowEpgItemsAtProviderClock`, because `get_short_epg` always starts at
  the provider's own "now" and cannot reach the programme actually on air; a
  changed setting drops the queue's cut windows, cached empty results and
  failure cooldowns as one, and a request that completes after the change is
  retired and re-queued whatever its outcome), the M3U player's
  `setCurrentEpgProgram` mirror and recording-start snapshot, the unified
  collection resolver (`StreamResolverService.loadEpgForItems`), the dashboard
  live cards' progress, and the recording stop-time overlap
  (`filterRecordingProgramsOverlap`).

Deliberately unshifted: catch-up URLs (built from the raw `programActivated`
programme), recording snapshots (provider data; only their display is
shifted), and the remote-control payload. Known limit: Stalker's bulk
`get_epg_info` and `get_short_epg` also start at the portal's "now" and the app
uses no past-reaching Stalker endpoint, so with a positive offset a Stalker
sidebar row whose true programme lies in the portal's past shows no preview
rather than a wrong one; under a negative offset the short-EPG window is widened
instead (`shortEpgWindowSize`, 15-minute slots, capped at 50 — the sidebar queue,
the active channel's panel fallback and the collection resolver all use it) so
it still reaches the programme on air, and preview cache entries are tagged with
the offset they were fetched for. Like the view mode, the control renders
wherever a guide exists, the browser PWA's provider guides included.

Both components stay presentation-focused; the reusable, view-agnostic pieces
(shared by the timeline and the list) are split out and re-exported from
`@iptvnator/ui/epg`:

- `epg-timeline.utils.ts` (axis/blocks/date helpers) + `epg-timeline-render.util.ts`
  (short-programme tiers, grouping, zoom bounds) — the ribbon geometry.
- `epg-archive.util.ts` — catch-up gating (`isWithinArchiveWindow`,
  `canCatchUpProgramme`, `epgDialogActionFor`) off `when`/`startMs` primitives.
- `epg-summary.util.ts` — `EpgTimelineSummary` + collapsed-summary progress maths
  (`summaryProgress` / `summaryMinutesLeft` / …).
- `epg-programme-dialog.service.ts` — `EpgProgrammeDialogService`, opens the
  shared details dialog and returns the chosen `live` / `timeshift` action.
- `epg-timeline-scroll.controller.ts` — `TimelineScrollController` (ribbon
  scrolling + channel-select auto-focus); timeline-specific, kept out of the
  component so it stays under the line ceiling.

The **list view** (`epg-list-view/`) composes those same shared modules — it does
**not** duplicate classification or gating logic. It reuses `classifyTimelineWhen`
/ `hasProgramsForDateKey` / `nearestDateKeyWithPrograms`, `epg-archive.util`,
`epg-summary.util`, the `epg-date` helpers, `EpgProgrammeDialogService`, and the
shared `app-epg-timeline-empty-state` — and drops all ribbon geometry, zoom, and
horizontal scroll. It filters the loaded window to the selected day (overlap-based,
matching `hasProgramsForDateKey`), sorts, and deduplicates via a pure
`buildEpgListRows` (`epg-list-view.utils.ts`); renders each row through the dumb
`app-epg-list-view-row`; and delegates its own vertical auto-focus + sticky
"now" strip to `EpgListScrollController` (`epg-list-scroll.controller.ts`). Render
states, the collapsed inline summary, the date stepper, catch-up/timeshift
activation, and the details dialog behave identically to the timeline. Both
views also carry the optional `guideAvailable` input and `openGuide` output:
the M3U host binds them in both branches, so the programme guide's Guide
action is reachable whichever view the setting selects.

- **One channel, preloaded window.** The panel always shows a single channel.
  Each provider returns a multi-day window in roughly one call (M3U
  `GET_CHANNEL_PROGRAMS`; Stalker `get_epg_info`; Xtream `get_simple_data_table`),
  so the whole ribbon is rendered up front and day navigation is **scroll within
  the loaded window** — no per-day lazy fetch. The date stepper / "Now" jump
  scroll the ribbon; the day label follows the scroll position.
- **Auto-focus on channel select.** When a channel's EPG (re)loads or the ribbon
  (re)mounts, the timeline centres the **currently airing programme** in the
  viewport **instantly** (`behavior: 'auto'`, no scroll animation) — selecting a
  channel lands on "now" without the user pressing the Now button. The jump is
  deduped by programme-set identity (`programsFocusKey`), so the 30s now-tick,
  zoom changes, or a host re-emitting the same data never re-jump the viewport;
  switching channels (or returning after viewing an empty-day channel) re-centres.
  The explicit "Now" button still animates (`behavior: 'smooth'`) since it is a
  deliberate user action. See `TimelineScrollController.maybeAutoFocus` /
  `focusCurrentProgram` in `epg-timeline-scroll.controller.ts`.
- **Controlled component.** `app-epg-timeline` is presentation-only: it takes
  `programs`, `archivePlaybackAvailable`, `archiveDays`, `activeProgram`,
  `isLivePlayback`, `loading`, `emptyReason`, `selectedDate`, `collapsed`,
  `summary` and emits `programActivated`, `returnToLive`, `selectedDateChange`,
  `openEpgSettings`, `retry`, `collapsedChange`. The host layout owns playback,
  persists the collapse state (`live-epg-panel-state` in localStorage), and (for
  the M3U player) the `EpgActions.setCurrentEpgProgram` / `setEpgAvailableFlag`
  / `setActiveEpgProgram` dispatches. The timeline owns the **single** panel
  bar — collapse chevron + channel name on the left, return-to-live / jump /
  date stepper on the right — and the collapsed inline summary; the former
  `app-live-epg-panel` wrapper has been removed from the live layouts.
- **Dynamic bar subtitle.** Under the channel name the bar shows the
  **now-playing programme title** when expanded and a `summary` exists
  (`.epg-timeline__subtitle`) — readable title style, not the uppercase mono
  label. During timeshift it switches to the archive programme with a `history`
  icon and cyan accent (`.is-arch`). It falls back to the static `sourceLabel`
  (`Timeline` / `Xtream` / `Stalker Portal`) only when collapsed or when the
  channel has no programme.
- **State-aware toolbar controls.** The right-side controls are **hidden** (not
  disabled) when they cannot act, so a channel with no EPG shows a clean bar
  instead of dead controls: `showRibbonControls()` gates "Now" + zoom to the
  `ribbon` state only (nothing to jump to or zoom otherwise), and
  `showDateStepper()` keeps the date stepper for `ribbon` **and** `empty-day`
  (the only states where the channel has EPG on some day), hiding it for the
  no-EPG-anywhere states and while loading. Return-to-live is a playback control
  (`!isLivePlayback()`) and is independent of EPG state.
- **State-driven affordances.** Blocks are coloured past / now / future, with a
  red "now" playhead. Catch-up "Watch" appears on past blocks — and as a
  start-over replay button on the currently-airing block — only when
  `archivePlaybackAvailable` (Xtream `tv_archive`, M3U `catchup-*`); Stalker is
  schedule-only (dimmed past + a notice, no false buttons). The "i" button opens
  the shared `app-epg-item-description` dialog with a state-aware action.
- **Empty / error states.** `emptyReason` selects one of six states
  (`loading` skeleton, `empty-day`, `channel-unmapped`, `provider-no-epg`,
  `m3u-needs-setup`, `error`) via `app-epg-timeline-empty-state`. Icon tone is
  neutral for info, blue for actionable, red for errors; an action button is
  shown only when one really exists. The empty-state host `flex: 1`-fills the
  area below the toolbar and centres within **that** (compact icon/title/sub),
  rather than a fixed `min-height` that used to overflow the compact inline panel
  and push the icon/text — and the `empty-day` action buttons — below the visible
  edge. `empty-day` itself is decided by `hasProgramsForDateKey`, which is
  **overlap-based** (a programme counts for a day when `[start, stop)` intersects
  it, end-exclusive) — so a film that starts the previous evening and runs past
  midnight still keeps the ribbon on "today" while it airs, matching the sidebar
  (which matches by "airing now"); a start-date-only check used to drop to
  `empty-day` after midnight even though the programme was on air.
- **One lane per channel.** `buildTimelineBlocks` reduces the listing to a
  single lane before anything is positioned (`resolveTimelineLane`,
  `epg-timeline-lane.util.ts`), for the ribbon, the multi-channel guide and the
  fullscreen panel alike. Providers sometimes merge a second schedule into one
  channel (a regional variant, or the same feed shifted by minutes); drawn by
  time, those cards sat on top of each other at every zoom. The lane keeps the
  non-overlapping set that covers the most air time (weighted interval
  scheduling; ties go to programmes that follow each other without a gap and
  carry more metadata). An overrun of up to five minutes (and never more than half
  of the programme) is not a conflict: the earlier programme is shortened to
  the next start. A schedule without overlaps
  passes through untouched.
- **Short-programme strategy.** In a proportional ribbon a 5-minute programme
  would be an unreadable sliver, so `buildTimelineRenderItems`
  (`epg-timeline.utils.ts`) applies a layered fix: (A) a **minimum block width**
  (`TIMELINE_MIN_BLOCK_WIDTH_PX`), taken from free air or from at most a fifth
  of the next block's width (that block's left edge moves, its end stays on the
  axis), never drawn over a neighbour; a short block with no room shrinks to a
  12px marker, and to a 2px sliver once it is itself a minimum width behind its
  time, so a long run of shorts cannot keep delaying what follows; (B) width-adaptive **content tiers** —
  `wide` (title + time, 3-line clamp) → `med` (one-line ellipsis) → `narrow`
  (**vertical title**, no time) → `micro` (just a marker); (C) a **hover/focus
  popover** revealing the full title + time + description for any non-`wide`
  block (it flips above the block when the panel is near the screen bottom);
  (D) a px-per-minute **zoom** (tick density adapts via
  `timelineTickStepForScale`): the toolbar's icon-only zoom button cycles
  three presets — day overview (`1`) → by hour (`1.75`, the default) →
  detailed (`3.4`, the scale a group chip expands to) — snapping a
  wheel-tuned scale to its band's successor (`TIMELINE_ZOOM_LEVELS`,
  `nextTimelineZoomScale`), while Ctrl/⌘ + wheel (and trackpad pinch) over
  the ribbon zooms continuously around the cursor within
  `TIMELINE_ZOOM_MIN..MAX` and `preventDefault`s so Chromium never page-zooms
  the same gesture; the current level lives in the tooltip/`aria-label` and
  a `data-zoom-level` attribute; and (E) **grouping** of ≥4 consecutive short
  (<10 min) programmes into one dashed "N short" chip when zoomed out
  (`scale < TIMELINE_GROUP_ZOOM_MAX`), expanded by clicking it. The ribbon
  canvas lives in the child `app-epg-timeline-track`; the parent owns the
  scroller, toolbar (icon-only "Now" + zoom buttons, both labelled through
  tooltip + `aria-label`, so the channel/programme heading takes every pixel
  the fixed-width controls leave) and state.
- **Panel height & titles.** Block titles wrap onto as many lines as the card
  height allows and are clipped (not single-line ellipsis); the foot ("ON NOW"
  tag / "Watch") stays pinned at the bottom. With an inline player the guide is
  a compact panel (`.epg.epg--inline` → `flex: 0 0 clamp(180px, 36vh, 264px)`
  in `_portal-layout.scss`) so the player stays dominant; with an external
  player the guide keeps `flex: 1` and fills the whole content area. In **list
  mode** the hosts also set `.epg--list`, which raises only the inline clamp
  (`--epg-inline-height: clamp(280px, 46vh, 430px)`) — vertical rows need more
  height than the ribbon; the timeline height is unchanged, and the collapsed
  56px clamp still wins because the modifier sets just the CSS variable.
- **Wide-tier description preview.** When a block is the `wide` tier (rendered
  width ≥ `132px`, i.e. long programmes and/or zoomed in) **and** the programme
  has a `desc`, a dimmed (`--text-secondary`) preview of the description renders
  under the title (`.epg-timeline__block-desc`). Gated to `wide` only, so
  narrower cards and the moderate default zoom stay clean; the full description
  still lives in the hover popover for every tier. To avoid ugly mid-line cuts,
  wide-tier `time`/`title`/`desc` use `flex-shrink: 0` so flexbox can never
  shrink them to a fractional height: each self-clips on **whole lines** with an
  ellipsis via `-webkit-line-clamp` (title ≤ 2 lines, description ≤ 3) instead of
  being cut mid-line by the parent's `overflow: hidden`. At the usual inline
  panel height the title + 3-line preview fit without the parent clipping at all.

### Playlist-Declared EPG Sources

Some M3U providers declare XMLTV sources in the playlist header instead of
requiring the user to add them in Settings. The importer extracts EPG URLs from
`#EXTM3U` header attributes `x-tvg-url`, `url-tvg`, and `tvg-url` in
`@iptvnator/shared/m3u-utils`, then stores the normalized, deduplicated
candidates on `Playlist.detectedEpgUrls`.

`Playlist.epgUrls` is the enabled playlist-scoped subset used for automatic
import and lookup. Two additional lists preserve user edits:

- `Playlist.manualEpgUrls` stores URLs the user explicitly added for this
  playlist, including detected catalog URLs the user manually enabled.
- `Playlist.disabledEpgUrls` stores source URLs the user removed from this
  playlist so playlist refreshes do not silently re-enable them.

The playlist editor's main Save includes valid new EPG rows in the same metadata
update as the title and other fields. Draft form controls are never persisted;
blank rows do not change the stored source set. A failed shared-server save keeps
the draft available for retry. The separate Save EPG sources action still applies
only EPG changes immediately; Close does not undo it or an applied source removal.
Both Save actions wait for pending EPG removals before assembling their source
state. Main Save prevents new source mutations while it waits and persists, so
late cleanup cannot overwrite a newly added EPG row.

The editor labels saved rows by recorded provenance: detected URLs are “From
playlist”, manual-only URLs are “Added manually”, and older rows without either
record use “Saved source”. Do not infer detection from enabled URLs. SQLite
metadata and source projections preserve that distinction, including
legacy rows with only an enabled set. Unknown-origin enabled guides survive
metadata edits and delayed source writes without being marked as detected.
Removing one records an exclusion, so a later header parse cannot re-enable it.
The detected summary counts the intersection of normalized enabled and detected URLs, excluding
manual-only sources, and describes current enablement rather than initial automatic
selection. A collapsed list exposes detected remote URLs that are not enabled.
Its rows mount only while open, initially 25 at a time; Load more reveals the
next batch and moves focus to its first action. Closing resets the batch limit;
enabling one applies immediately, records the explicit manual selection and removes
only that URL's disabled marker. Global EPG membership is a separate visible status;
adding a URL to global settings does not remove it from the playlist.

- Up to five detected URLs are enabled automatically.
- Larger header lists are treated as provider catalogs. The importer keeps all
  candidates in `detectedEpgUrls`, but auto-enables only recommended URLs whose
  `guides/<country>` path matches playlist hints such as `tvg-country` or the
  country suffix in `tvg-id` (`channel.ua`). Language hints are used only when no
  country hints are present. If no recommendation can be made, the importer
  falls back to the first five detected URLs so generic provider catalogs still
  produce usable local EPG sources instead of silently enabling none.
- Recommendations are capped so a malformed or global provider list cannot
  start dozens of XMLTV downloads during playlist import.

These URLs are playlist-scoped by default:

- `libs/m3u-state` auto-fetches enabled `epgUrls` when M3U playlists are
  loaded, added, or refreshed, using the same EPG progress/import pipeline as
  Settings-managed XMLTV URLs. Before fetching, playlist URLs already present in
  global Settings are filtered out so the same XMLTV URL is not downloaded
  twice. Within a running session, the effect remembers the last fetchable URL
  set per playlist and only re-fetches when that URL set changes; metadata-only
  edits such as renaming a playlist or hiding groups do not re-download local
  EPG sources. When the local URL set expands, only newly added fetchable URLs
  are downloaded; disabling or removing one source does not re-download the
  remaining sources. Explicit playlist refreshes bypass that session fetch key
  and re-download the current fetchable local EPG URLs. Partial metadata updates
  that omit `epgUrls` preserve the previous fetch key, while an explicit empty
  `epgUrls` list clears it. Add/update metadata effects trigger playlist-local
  EPG fetches only after the playlist persistence call succeeds, and metadata
  updates that do not include any EPG source fields do not evaluate the fetch
  plan.
  An awaited shared-server save publishes metadata with `persist: false`; it
  still evaluates EPG changes after that successful save without another write
  or cancellation of an unrelated pending metadata write.
- The Electron EPG database stores `source_url` on imported programs so current
  program lookups can ask for the active playlist's EPG sources first. Existing
  databases backfill this column from `epg_channels.source_url` once, in bounded
  batches, after the scoped indexes are created. When multiple EPG files reuse
  the same XMLTV channel id, the channel row keeps its original `source_url`
  attribution instead of being overwritten by the last imported source; program
  scoping remains source-specific through `epg_programs.source_url`.
- `ChannelListContainerComponent` enables EPG rows when either global settings
  URLs or the active M3U playlist has `epgUrls`. Its refreshes follow
  `EpgService.epgDataRefreshed$` (an import, a mapping, a changed set of global
  sources) and are debounced by 2 s, so several playlist-local XMLTV imports
  completing close together coalesce into one EPG refresh. The list does not
  listen to `epgAvailable$`: it repeats `true` after every schedule read, and
  each refresh asks for the icons of the whole list. Rollback:
  `localStorage['m3u-channel-list:epg-fast-path'] = 'off'`, read when the list
  opens. The visible channel list also
  refreshes when the effective EPG source context changes, so a playlist whose
  `epgUrls` arrive after the channels are rendered does not wait for the next
  periodic refresh before showing current programs. A successful EPG import
  clears current-program lookup caches before publishing the refresh, so an
  early "no current program" lookup cannot mask freshly imported rows until the
  TTL expires.
- Scoped lookups fall back only to Settings-managed EPG URLs for channels
  missing from the playlist-declared source. Playlist-local sources from other
  playlists are not treated as global fallback sources. The one opt-out is
  `EpgLookupOptions.anySourceFallback` (renderer-only, never forwarded to the
  bridge): after the scope — playlist sources, then the global ones — has
  answered, the keys still without a programme are retried once against every
  imported source through the source-less batch path and its cache. The
  ladder has the same shape with or without the bridge's batch endpoint: on
  an older preload the scoped pass runs as per-channel scoped lookups
  (`getScopedCurrentProgramForChannel`, same scope -> fallback-scope walk,
  same scoped cache key) and only the any-source retry is source-less.
  Collapsing that preload straight into the source-less lookup would drop
  the caller's scope, which is what the scopes exist to prevent. The
  dashboard live
  rails pass the option: without it a favourite whose guide only exists in
  another playlist's XMLTV showed no programme on the dashboard while its
  "See all" row — resolved by `StreamResolverService`, which never scopes by
  source — had one. They still ask **per source scope**, one lookup per
  distinct set of playlist-declared XMLTV URLs, and namespace the answers by
  that scope: a `tvg-id` is unique inside a guide, not across imports, so a
  single flat map keyed by lookup key alone would hand one playlist's card
  the programme another playlist's guide resolved for the same id. Playlists
  sharing a guide share one lookup. Only a card that carries a real XMLTV key
  is widened: an Xtream or Stalker card has none, so its lookup key is just
  its display title, and searching every guide by title would let a
  same-named M3U channel answer for a portal channel. Those cards keep the
  strict scope (their own programmes come from the portal), and the
  any-source flag is part of the scope identity so the two never share an
  answer. Wiring: `DashboardLiveEpgPresenter` in
  `libs/workspace/dashboard/feature/src/lib/rails/`. The channel list keeps the strict scope.
  The M3U rows of the Favorites and Recently viewed live lists read "on now" with one source-less
  `getCurrentProgramsBatch` call per load (`m3u-current-programs.ts` in
  `portal/shared/data-access`), never a full schedule per row; only a preload
  without the batch endpoint, or `localStorage['iptvnator.collectionEpgBatch'] = 'off'`
  (remove by 0.29.0), reads schedules per row. Single-channel current
  program lookups include the source URL set in their cache and in-flight keys,
  so playlist-local and global lookups deduplicate without reusing the wrong
  source scope. Batch current-program lookups use the same source-scoped
  per-channel TTL cache and order-insensitive in-flight batch deduplication
  before reaching IPC; missing exact channel-id matches are resolved with batched
  id/display-name candidate queries rather than a per-channel fallback loop.
  The timeline looks for an active exact name in SQLite first, so an exact
  match in the global guide can use the existing channel-name index.
  Small candidate requests filter in SQLite. They use `LOWER()` for ASCII
  keys and a SQLite function backed by JavaScript's Unicode-aware
  `toLowerCase()` for non-ASCII keys. Large batches scan the scope once and
  apply the same folding in JavaScript.
  The id and display-name lookup tables are built once per candidate list
  (`epg-channel-candidate-index.util.ts`). Every id list bound into SQL on this path (candidate keys,
  current-programme channel ids, manual-mapping keys) is chunked below SQLite's
  32,766-variable limit, so playlists with tens of thousands of channels still
  resolve. The "airing now" window compares normalized UTC instants in SQLite
  at the same precision as the schedule. It returns UTC timestamps even for
  previously stored zone-less rows.
  The query filters on widened raw bounds before normalizing cached timestamps.
  Scoped and unscoped reads rank matching slots by start and title per channel.
  For the same slot they take the row with the latest corrected end, using
  source URL and row ID to break ties.
  For consecutive listings in the same guide with different starts and the
  same end, both the current programme and single-channel schedule end
  the earlier listing at the next start. This happens before merging
  identical slots across guides. The stored XMLTV times stay unchanged.
  After the scoped + legacy
  candidate queries, any candidate that resolved by id/display-name but still has
  no in-scope current programme is retried once **unscoped** (all sources),
  mirroring the timeline's own unscoped `getChannelPrograms` lookup. This keeps
  the channel-list "now" line consistent with the timeline when a channel's row
  and its programmes carry different `source_url` values (shared XMLTV ids across
  multiple imports), where the channel resolves in scope but its programmes are
  tagged with a source that is not currently enabled.
  When upgrading an existing database whose historical programs have no
  `source_url`, scoped program and metadata queries try those legacy unscoped
  rows only after the requested source scope returns no result, so old EPG data
  remains visible without taking precedence over freshly imported scoped data.
  Channel metadata lookups use the same playlist-first, Settings-managed
  fallback strategy so icons and display names can still come from global EPG
  sources when the playlist-local guide only supplies programs. If multiple EPG
  sources reuse the same XMLTV channel id, channel metadata and display-name
  fallback lookups take the requested source's snapshot when it exists,
  including the name of an archived channel. For caches without a snapshot
  in that scope, the channel row or matching programmes can still establish
  source ownership. The global row supplies scoped freshness only when its
  source was requested and the channel has no per-source snapshots.
- The playlist details dialog shows enabled EPG URLs with explicit actions to
  refresh, remove, or add a source to global Settings. It also allows adding one
  or more manual playlist-local sources and indicates when additional detected
  candidates were not auto-enabled. Removing a playlist-local source also
  clears programs tagged with that `source_url` and prunes only orphaned channel
  rows for that same source before saving the playlist metadata change, so a
  failed cleanup keeps the source enabled and visible. Shared XMLTV channel ids
  from other sources are preserved. Detected playlist sources are not silently
  promoted to global settings.

### Performance Optimizations

| Optimization                  | Implementation                                            |
| ----------------------------- | --------------------------------------------------------- |
| **Virtual Scroll**            | CDK virtual scroll for 90,000+ channels                   |
| **Computed Signals**          | `enrichedChannels` computed signal replaces template pipe |
| **Debounced Search**          | 300ms debounce on search input                            |
| **Global Progress Tick**      | Single 30s interval instead of per-item intervals         |
| **OnPush Change Detection**   | All components use OnPush                                 |
| **Infinite Scroll in Groups** | IntersectionObserver loads 50 channels at a time          |
| **Memoized Group Enrichment** | `enrichedGroupChannelsMap` computed signal                |

### Tab Components

#### AllChannelsViewComponent

- **Inputs**: `channels`, `channelEpgMap`, `channelIconMap`, `progressTick`, `shouldShowEpg`, `itemSize`, `activeChannelUrl`, `favoriteIds`
- **Outputs**: `channelSelected`, `channelPlaybackRequested`, `favoriteToggled`, `sidebarToggleRequested`
- **Features**: Workspace search, persisted channel sorting, virtual scrolling, no-results placeholder

#### GroupsViewComponent

- **Inputs**: Same as AllChannelsViewComponent + `groupedChannels`
- **Outputs**: `channelSelected`, `channelPlaybackRequested`, `favoriteToggled`, `hiddenGroupTitlesChanged`, sidebar sizing outputs
- **Features**: Resizable groups rail, local group search, group visibility management, persisted selected-group channel sorting

#### FavoritesViewComponent

- **Inputs**: `favorites`, `channelEpgMap`, `channelIconMap`, `progressTick`, `shouldShowEpg`, `activeChannelUrl`
- **Outputs**: `channelSelected`, `channelPlaybackRequested`, `favoriteToggled`, `favoritesReordered`
- **Features**: Drag-and-drop reordering with CDK DragDrop, read-only channel details context menu

#### RecentViewComponent

- **Inputs**: recent channels, `channelEpgMap`, `channelIconMap`, `progressTick`, `shouldShowEpg`, `activeChannelUrl`
- **Outputs**: `channelSelected`, `channelPlaybackRequested`, `removeRecent`
- **Features**: Read-only channel details context menu, row-level and context-menu removal

## EPG Integration

### Renderer XMLTV backend

`EPG_RUNTIME_BACKEND` from `@iptvnator/services` resolves a partial
`EpgRuntimeBackend` per call. By default it reads the current desktop
preload. An override owns the whole XMLTV surface. A missing method disables
its capability, even when the preload has it. Preserve method receivers and
resolve pending reads after preference hydration. Keep the same backend
identity while a guide is active. The Xtream name cache uses this identity
to discard stale IDs and pending matches on a switch.

`EpgRuntimeBridgeService` retains preference and revision guards.
Source reconciliation resolves the handler after playlist inventory loads.
Only a reconciliation through the preload acknowledges the native scheduler
preference.
Xtream name matches, programme lookups and batch-only mappings keep their
individual method checks. Explore airings still require parental access.
The native scheduler preference, provider guides and provider catch-up use
their own runtime contracts. No browser XMLTV backend is registered yet.

### Global EPG preference

`Settings.epgEnabled` is a default-on opt-out shared by Electron and the PWA.
Settings → EPG stages the switch until Save. Turning it off preserves source
addresses, mappings and committed XMLTV data, while hiding programme panels,
guide commands, row previews and EPG source editors. Channel logos supplied by
the playlist or provider remain visible; XMLTV-only artwork is not requested.

`EpgPreferencesService` gates import and lookup transports. Settings hydration
blocks requests until the saved preference is known. Preference changes retire
the source lookup revision, which clears ephemeral previews and fences late
responses across XMLTV, portal stores, collections and the dashboard. Electron's
`EPG_SET_ENABLED` drains active and queued imports without clearing the database.
Startup synchronizes the native preference in the existing source-reconciliation
IPC before reconciling source data, including when a renderer reopens over a
reused native worker. Its acknowledgement avoids a separate enable command.
Actual changes still synchronize the worker; overlapping updates use the latest
acknowledgement and failures retry. Completed settings writes also retire older
EPG activation continuations, so delayed source reconciliation cannot re-enable EPG
after a newer saved opt-out; failed writes do not retire the committed change.
Reconciliation after a native acknowledgement uses the latest committed source
URLs, so an older save cannot restore obsolete ownership.
Suspension clears session fetch markers after writers drain, so a source that
becomes stale while disabled can refresh on resumption; fresh stored data still
skips downloading through the ordinary freshness check.
The resumable list follows `filterPlaylistEpgUrlsForFetch`: global sources stay
eligible, while local playlist paths require explicit manual provenance. The
ownership inventory remains intact for reconciliation and lookup retirement.
Read helpers for programme and channel metadata lookups load on the first
subscribed lookup, keeping source imports and settings hydration on the small
startup path. Concurrent reads share that module; failed chunk loads can retry.
Requests retain their source revision across loading, so a retired request
cannot start after the chunk arrives or survive an EPG off/on cycle.
Re-enabling restores ordinary loading and freshness checks without a restart.
Archive browsing through the programme guide is unavailable while EPG is off.


### Xtream channel-row programme refresh

The "current programme" line under each Xtream Live TV channel used to be
written only when a row scrolled into view, when an EPG result arrived, or
when the display offset changed. Nothing re-evaluated it as wall-clock time
passed, so once a programme ended the row stayed on it until the category was
left and re-entered (#767).

The rows on screen are requested whenever the list's current viewport renders
a new range or the list itself changes (another category, search or sort).
The list follows `toObservable(viewport)` and `filteredChannels`, not the
first viewport's `renderedRangeStream`: the viewport is recreated each time the
list leaves the DOM (loading skeleton, a search without results), and a new
category can render the same index range, which the range stream does not
re-emit. Either way the rows used to wait for the one-minute tick below.

`PortalChannelsListComponent` re-checks the rows on screen once a minute. The
rules, each of which exists to avoid a specific failure:

- A programme still on air only has its **progress bar** advanced. No cache
  read, no request: a row with nothing to learn must not cost traffic.
- Once it ends the row is re-picked from the queue's cache, and only a
  programme that is **on air or upcoming** may replace it. A finished
  programme is never re-applied — it would keep presenting itself as current,
  and the earliest-item fallback that fills a blank row on first paint would
  move an advanced row *backwards*.
- A cached guide whose programmes have **all** ended is dropped
  (`EpgQueueService.invalidate`) and refetched, because the queue skips any
  stream that still holds a cached answer. An **empty** answer means the
  provider has no guide for that channel and is left alone; re-asking would
  put one call per EPG-less visible row on the wire every minute.
- What is on screen stays there until a replacement arrives, so a refreshing
  row never blanks out.

A programme occupies `[start, stop)` in every one of these comparisons, so
"has it ended" and "what is on air" cannot disagree on the boundary instant.
The selection rules are pure functions in
`libs/portal/xtream/feature/src/lib/portal-channels-list/epg-preview-program.ts`
and take an explicit `nowMs` in the PROVIDER's clock (`epgProviderClockMs`),
never `Date.now()`.

Two root-provided services exist because a live layout mounts the channel list
more than once — the sidebar and the fullscreen channel panel render side by
side — over one shared `EpgQueueService`:

- `EpgRefillLimiter` is the floor on dropping an exhausted cache, the one
  place that overrides the queue's own throttling. A provider whose guide has
  genuinely run out answers the refill with the same finished programmes, so
  without a floor the row would ask again on the very next tick. Records carry
  the owning playlist, since a stream id is provider-local and the service
  outlives a playlist switch, and they expire by age rather than by viewport
  membership — a claim dropped when its row scrolled away would be handed back
  the moment the user scrolled to it again.
- `EpgRefreshCoordinator` owns the single timer and merges what every mounted
  list needs into one queue request. `EpgQueueService.enqueue` is latest-wins:
  it bumps one generation, replaces the queue and the visible set, and drops an
  earlier caller's entries after its XMLTV await. Separate timers would cancel
  each other whenever both lists had rows to fill, which is exactly what
  happens on a programme boundary. Each list still decides for itself what is
  stale (that reads only its own state) and contributes its whole visible
  slice, since the queue drops anything outside the visible set it was last
  handed; a channel both lists show is fetched once, and playlists stay apart
  because their credentials differ. The queue itself belongs to one account
  (normalized server URL plus username) at a time: stream ids are
  provider-local, so another account's `enqueue` retires every cached preview,
  cooldown, prefetched XMLTV entry and queued id, discards that account's
  requests still in flight, and the running loop continues with the latest
  credentials. Lists read `getCached(streamId, credentials)`, which answers
  nothing for another account's cache, and drop an `epgResult$` emission
  whose `ownerKey` is not the shown playlist's (`isResultFor`): a late answer
  can land after the list switched playlist but before its first `enqueue`.

### Streaming XMLTV parser

The Electron worker opens an authorized source and passes its decoded byte
stream to `runEpgImport` from `@iptvnator/shared/epg-store`. The store uses
one `StreamingEpgParser` from `@iptvnator/shared/epg-parser` per source,
feeds it UTF-8 chunks with `write` and calls `finish` at EOF. Channel and
programme callbacks stage batches before the complete guide is available.
Fast store imports buffer at most 500 valid programmes per callback so XML
slices can be released after two 250-row SQLite inserts. Progress still
counts every 1,000 records, including invalid ones, and the final partial
batch. Direct parser callers keep their configured batch size by default.
The worker owns authorization, proxy and trust settings, the cancellation
signal, progress IPC and the writer permit.

The parser keeps a bounded timestamp cache and reads adjacent simple records
directly after a confirmed SAX programme boundary. A title, description,
category, episode number or rating value may consist of one complete CDATA
section. Its contents stay literal, including XML entities. In ordinary
text the same fields decode the five predefined XML entities once. Numeric
references, unknown entities, mixed text, adjacent sections, a closing
bracket or carriage return in CDATA, surrogate pairs and records split
across chunks stay with SAX.
`IPTVNATOR_DISABLE_EPG_FAST_IMPORT=1` disables the fast path. The database
imports the timestamp helpers from `@iptvnator/shared/epg-parser/time` so
legacy timestamps and XMLTV use the same normalization without loading the
SAX parser in the database worker.

### XMLTV import and publication

Open one dedicated SQLite connection per import. Construct `EpgImportWriter`
with that connection, the optional separate catalogue path used for archive
retention and the availability of the HTTP validator table. Close the
connection in the runtime after success, cancellation or failure. This also
releases file-backed staging tables. Never reuse that connection for a second
source. The [desktop cache](../../libs/shared/database/README.md#desktop-xmltv-cache)
owns the schema, legacy fallback and migration.

The opener returns a stream for a full response. It may return `undefined`
only after validating a conditional 304, waiting for the earlier writer and
checking archive cutoff and channel ownership. For full imports the store
waits before publishing. The worker can overlap one additional remote guide
when saving at least 100,000 staged programmes on the dedicated cache. The
staged count accounts for duplicates and invalid intervals. Progress during
publication reports committed work in 10,000-row increments. A rejected final
commit rolls back metadata, programmes and validators together.

Keep the per-connection tuning and fast import switches. A large publish can
temporarily grow the default 8 MiB page cache to 32 MiB, restoring the budget
in a finally block. Preflight archive decisions apply only when the SQLite
data version still matches. If it has changed, reconcile against current data
under the writer lock. Import and clear use the same surviving channel
metadata rules.

Every remote XMLTV download in Electron sends `XTREAM_CLIENT_USER_AGENT`,
whatever its URL or origin (Settings or a playlist): some panels refuse the
Axios default on `xmltv.php`, and such a feed can also sit behind another
address. A playlist's own User-Agent is not applied to its guides.

### XMLTV response compression

The shared decoder used by the Electron EPG worker decodes HTTP `Content-Encoding` layers in reverse
order before parsing XMLTV. URL (including redirects), MIME type and filename
checks identify gzip (`.gz`) and XZ (`.xz`) files independently of HTTP
compression. Remote responses without any file-compression hint are not probed.
After HTTP decoding, a streaming stage checks up to six leading bytes for gzip
(`1F 8B`) or XZ (`FD 37 7A 58 5A 00`). A matching signature triggers exactly
one file decompression; otherwise the body passes through unchanged. This also
supports providers describing a single gzip layer with both metadata forms.
For a gzip file, zlib uses 128 KiB output buffers so fewer listings straddle
chunks. This applies to local and remote files. HTTP content decoding keeps
its existing buffer sizes. `IPTVNATOR_DISABLE_EPG_FAST_IMPORT=1` restores
the default gzip file buffer size.
XZ uses `xz-decompress`, a streaming WebAssembly decoder embedded in its
JavaScript package; no native addon or separate WASM asset is required.

The probe preserves bytes across chunk boundaries and keeps bounded buffering
and stream backpressure. Recognized but invalid or truncated gzip/XZ fails the
import; it is not retried as plain XML. Source errors and consumer cancellation
terminate the whole decoding chain. The decoder does not recursively unpack
file layers or change XML parsing, source reconciliation, or database persistence
contracts. Decoder tests cover split signatures, HTTP layers, corrupt/truncated
files, source errors and cancellation for both file formats.

After all decompression stages, the store uses a single UTF-8 stream
decoder per import. It retains incomplete multibyte characters across chunks
and flushes before finishing SAX parsing, preserving channel IDs and programme
text in both remote and local feeds without buffering the whole guide.

### Local XMLTV files

An EPG source is not necessarily a URL. Settings → EPG and the playlist
dialog accept, next to `http(s)` links, a file on the user's computer in any
of these shapes (Electron only — the PWA has no EPG import at all):

- a `file:` URL (`file:///home/you/epg/guide.xml.gz`, `file:///C:/epg/guide.xml`)
- an absolute POSIX path (`/home/you/epg/guide.xml`)
- a Windows drive or UNC path (`C:\epg\guide.xml.gz`, `\\nas\share\guide.xml`)

Both surfaces also offer a folder button that opens the native file picker
(`EPG_OPEN_FILE_DIALOG` → `ElectronBridgeApi.openEpgFileDialog`, gated on
`RuntimeCapabilitiesService.supportsEpgFilePicker`) and writes the chosen
absolute path into the row. Relative paths are refused: the main process
has no meaningful working directory to resolve them against. The value is stored exactly as typed
(trimmed) and is the source key everywhere — freshness, reconciliation, the
progress panel and `epg_channel_sources` all treat it like a URL string.

The shape rules live in one place, `classifyEpgSourceReference()` in
`libs/shared/interfaces/src/lib/epg-source-reference.util.ts`, and both
forms validate through its structural `validateEpgSourceReferenceControl`.
In the worker, `openEpgSourceStream()` (`epg-source-stream.ts`) is the single
entry that yields decoded XMLTV bytes: remote sources still go through
`requestWithValidatedRedirects` with the private-network/TLS trust policy,
while local sources are read with `fs.createReadStream` behind the same
signature-sniffing decompression stage the HTTP path uses, so `.xml`,
`.xml.gz`, `.xml.xz` and extension-less gzip/XZ files all parse. The native
XMLTV picker includes `xz` in its extension filter. A missing file, a
directory, or a truncated compressed file fails the import; nothing is retried
as XML.

**Provenance rule.** Only values the user chose or typed by hand may be
local, and the decision is enforced in the main process, not in the form.
The local branch bypasses `validateRemoteUrl` (which only knows http/https),
so two layers guard it:

- Header-declared M3U sources (`x-tvg-url`/`url-tvg`/`tvg-url`) are filtered
  to remote links — `extractM3uEpgUrls` no longer matches `file:`, and
  `resolvePlaylistEpgSourceState` / `filterPlaylistEpgUrlsForFetch` drop a
  legacy non-remote entry that older versions stored from a header unless it
  also appears in `manualEpgUrls`. A downloaded playlist cannot point the
  importer at a file on disk; a user whose own local M3U references a local
  XMLTV adds that file in the playlist dialog instead.
- `FETCH_EPG`/`EPG_FORCE_FETCH` carry renderer-supplied strings, so
  `EpgWorkerService.startFetch` asks the main-process
  `EpgLocalSourceAuthorizer` (`epg-local-source-authorizer.ts`) before a
  local path reaches the worker. A path the native picker returned is trusted
  at once; a hand-typed path is confirmed once in a native message box the
  renderer cannot fake, and a refusal fails that fetch — the progress panel
  shows it with Retry ("Retry to be asked again") and the IPC result does
  not report success. Allowed paths persist under
  `TRUSTED_LOCAL_EPG_SOURCES` in the main-process config (`store.service.ts`)
  so startup refreshes need no prompt. The worker's local branch opens only
  when main set `allowLocalFile` on the fetch options — the flag is never
  taken from the renderer — and the service defaults to a deny-all authorizer
  until `epg.events.ts` installs the persisted one, so a missing wiring fails
  closed. This mirrors `save-file-dialog` → `write-file` for playlist exports.

### EpgService (`@iptvnator/epg/data-access`)

```typescript
class EpgService {
    // Fetch EPG for multiple URLs
    fetchEpg(urls: string[]): void;

    // Get programs for a channel (fills currentEpgPrograms$)
    getChannelPrograms(channelId: string): void;

    // The stored EPG changed: drop the airing cache, re-read the open channel
    refreshEpgData(): void;

    // Batch fetch current programs
    getCurrentProgramsForChannels(
        channelIds: string[],
        options?: { sourceUrls?: string[] }
    ): Observable<Map<string, EpgProgram>>;

    // Batch fetch XMLTV channel metadata for logo fallback
    getChannelMetadataForChannels(
        channelIds: string[],
        options?: { sourceUrls?: string[] }
    ): Observable<Map<string, EpgChannelMetadata | null>>;

    // Observables
    epgAvailable$: Observable<boolean>;
    // Stored EPG data, its global sources or a mapping changed
    epgDataRefreshed$: Observable<void>;
    currentEpgPrograms$: Observable<EpgProgram[]>;
}
```

`currentEpgPrograms$` holds the schedule of the last channel passed to
`getChannelPrograms`. When the stored EPG changes it is read again for that
channel, so the open channel's panel does not stay empty or stale until the
next zap: after a successful `fetchEpg`, any import progress reaching
`complete` (a refresh or retry from Settings, a startup or background
import), an EPG source or display offset change, and a manual mapping saved
or removed in the mapping dialog (`refreshEpgData()`). Reads are numbered: one publishes only
while its channel is still open and nothing newer has published. A refill
runs in the background — it passes `rejectOnError`, so an unreadable database
rejects instead of answering an empty schedule, and a failed refill keeps the
schedule on screen without a toast. A channel without an EPG key calls
`clearSchedule()`. This logic lives in `epg-schedule-feed.ts`, loaded with the
first channel opened, so it stays off the startup path (`renderer.initialBytes`).

The single-channel schedule (`EpgQueryService.getChannelPrograms`, main
process) is a window around now in the provider's clock, after applying the
saved EPG display offset, not the oldest rows: the upcoming
programmes (the one airing included) and the nearest past ones, oldest
first, with an ordinary window of up to `CHANNEL_SCHEDULE_LIMIT` (500)
distinct slots. For each channel and title, the schedule groups equal start
instants before taking its upcoming and past limits. The grid uses the same slot
identity. Both reads keep the latest eligible end at millisecond precision
when sources disagree and return the selected times as UTC.
Stored rows remain source-scoped. The past reserves up to
`CHANNEL_SCHEDULE_PAST_SLOTS` (250)
and takes whatever the upcoming rows leave, so a long history cannot fill
the cap and hide today. When the channel advertises catch-up days, the
M3U player, unified collections and the Xtream XMLTV schedule keep all
available slots within that window. The M3U player keeps the same window
on background refills. The query filters unsupported timestamps and nonpositive
durations before applying the limits. When sources disagree on a slot's end
time, the latest valid end
decides which half contains that slot. Both halves are returned in
chronological order regardless of the offset in the stored time.

### EPG Components

| Component                     | Purpose                                                                                                                                                                       |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EpgTimelineComponent`        | Horizontal timeline for one channel                                                                                                                                           |
| `EpgListViewComponent`        | Vertical single-day list alternative                                                                                                                                          |
| `EpgItemDescriptionComponent` | Program details dialog                                                                                                                                                        |
| `EpgGuideComponent`           | Multi-channel programme guide grid fed by `EPG_GUIDE_SOURCE` (rows: `EpgGuideRowComponent`, toolbar: `EpgGuideToolbarComponent`, docked strip: `EpgGuideNowPlayingComponent`) |

## Video Player

**Location**: `libs/playlist/m3u/feature-player/src/lib/video-player/`

### Supported Players

- **ArtPlayer** (default) - Modern player with plugins
- **Video.js** - Fallback with HLS support
- **HTML5** - Basic video element
- **Audio** - For radio streams

### Player Features

- Channel navigation (prev/next)
- Favorites toggle
- EPG sidebar
- Collapsible inline EPG panel for internal players, persisted through the
  shared `live-epg-panel-state` preference
- Programme guide (multi-channel grid) in guide mode — see "Programme guide" below
- Channel info overlay
- External player support (MPV, VLC) in Electron
- M3U archive/catch-up playback for supported replay schemes

### Archive / Catch-Up Playback

- The shared EPG UI only shows the archive replay badge when the host confirms
  that the selected M3U channel has a playable replay scheme. Archive days
  alone are not enough.
- M3U catch-up support is resolved in `@iptvnator/shared/m3u-utils` from channel metadata and
  the archived program start time.
- Both full and streaming imports apply `#EXTM3U` defaults to each channel.
  Channel settings take precedence. The parser omits `catchup-type` (an alias
  of `catchup`) and `catchup-enable`, so import reads them from the retained
  `#EXTINF` line. A channel switching to `shift` skips an inherited `append`
  template. `catchup="none"` or `catchup-enable="0"` disables replay.
- The first nonblank `catchup-days`, `timeshift` or `tvg-rec` sets the archive
  window. An explicit zero disables replay even with a source. An omitted
  window allows a full HTTP(S) `catchup-source` or an `append` suffix on an
  HTTP(S) stream. The EPG treats zero days as unbounded only when the channel
  separately reports replay support.
- Sources support Kodi placeholders and TiviMate-style start and end times
  such as `${(b)yyyyMMddHHmmss|UTC}` and `${(e)yyyyMMddHHmmss|UTC}`. An end
  or duration requires a programme stop. Sources without recognised templates
  use `utc` and `lutc`. Without a source, shift (including the implicit
  same-stream fallback) and Flussonic require positive archive days.
- Active replay is stored separately from the selected channel in
  `playlistState.activePlaybackUrl`. Inline and external players use
  `activePlaybackUrl ?? activeChannel.url`, and returning to live playback
  clears the override.
- The unified favorites/recent live tab
  (`libs/portal/shared/ui/.../unified-collection/unified-live-tab.component.ts`)
  hosts the same timeline but does not use the NgRx playlist state; it keeps
  its own `activeTimeshift` signal and hands it to
  `createUnifiedLiveCatchup` (`unified-live-catchup.ts`), which resolves the
  replay URL with `resolveM3uCatchupUrl` and swaps the inline player's
  playback target (or hands the URL to the configured external player).
  Selecting another channel,
  closing the player, or "Return to live" clears the override.
- That tab's rail loads "now playing" for all rows at once
  (`unified-live-epg-refresh.ts`): one batched IPC request for all M3U rows
  (`m3u-current-programs.ts`), provider or IPC requests per row for Xtream and
  Stalker. It loads when the list,
  the display offset, a channel mapping or the guide setting changes. Selecting
  a channel reloads only when the last load is more than a minute old, and a
  played row that only moves to the top of Recently viewed does not reload a
  fresh map. The 30 s progress tick batches only M3U rows whose programme
  has ended on the provider clock or whose last lookup found a gap.
  After ten minutes, rows that have never returned a programme are
  checked every five minutes instead.
  New signals read by a selection must stay out of the load effect.
  `localStorage['iptvnator.collectionEpgFreshness'] = 'off'` reloads on every
  selection again (remove by 0.29.0).
- Catch-up activation is never silent: if the replay URL cannot be resolved
  for a programme the user clicked, both hosts surface a
  `EPG.TIMELINE.CATCHUP_FAILED` snackbar instead of doing nothing.

### Copy archive URL

Programme details opened from the EPG timeline or list offer **Copy archive
URL** when catch-up is available. Xtream Live TV, M3U playback and their
Favorites/Recent live tabs resolve the same URL as archive playback without
selecting a programme or changing the player. Stalker and unsupported/expired
archive entries expose no copy action. The full M3U guide supports archive
playback but does not expose the copy action.

The URL can contain account credentials; the dialog explains that external
players may also need the source's HTTP headers. Copy is explicit, errors use
localized feedback without raw URLs, and each explicit request supersedes older
unresolved copies. Only the latest request may update the clipboard or feedback,
so a slow resolver cannot block another channel or overwrite its copied URL. Timeline/list dialogs capture the host's source/channel
`archiveContextKey`, refuse actions after it changes, and unsubscribe when
the view is destroyed. A copied M3U start-over URL need not stop at the programme's
end. Copying a URL does not download or preserve an expiring archive.

### Programme guide

Past programmes on supported M3U channels can be replayed from the guide using
its existing archive window and display-offset rules. Selecting another channel
suppresses its external live launch before resolving the archive URL. If a
refresh makes an open dialog's row obsolete, Watch reports the existing catch-up
failure message; reopen the programme from the updated guide to retry.

`app-epg-guide` (`libs/ui/epg/src/lib/epg-guide/`) is a host-agnostic
multi-channel grid. It reads everything through the `EPG_GUIDE_SOURCE`
injection token (`epg-guide-source.ts`): the scope-resolved channel list
(`EpgGuideChannel { id, number, name, logoUrl, epgKey }`), the available scopes
(all / group / favorites), `loadPrograms(window)` and `loadCoverage(window)`
for a provider-clock time window, the active channel and `activate(id)`. An
optional `searchPrograms(query)` returns `EpgGuideSearchHit { channelId,
program }`, where `channelId` is `null` when the host cannot say which row a
hit belongs to. The M3U adapter is `M3uEpgGuideSourceService`
(`libs/playlist/m3u/feature-player/src/lib/epg-guide/`): channels come from
NgRx, `epgKey` uses the `tvg.id → tvg.name → name` chain, and the two bridge
reads `EPG_GET_PROGRAMS_FOR_CHANNELS` / `EPG_GET_PROGRAM_COVERAGE` resolve keys
in the main process (manual mappings first, then the metadata lookup shared
with the sidebar) and return programmes keyed by the requested key. Queries
are unscoped, like the timeline.

Two groups can list the same stream with the same channel id.
The adapter builds a unique row id within each scope by
prefixing every row with its position in the scope (`<index>:<channel id>`) —
the guide keys its programme, coverage and selection maps by row id, so
without that both copies lit up as playing and activating either one played
the first, and suffixing only the repeats was not enough because a real
channel id can itself look like a generated suffix (ids `x`, `x`, `x#1`
produced `x#1` twice). Ids move with the scope and the channel list, so only
ids the guide was just handed may be passed back. The active channel is
resolved to a row in three steps, because the store spreads the selected
channel (identity is gone) and copies can share an id: the row whose channel
matches the playing one field for field (every field except the
reducer-rewritten `epgParams`, key order ignored — `isSameChannelEntry`),
else the first same-id row with the same stream url, else the first same-id
row; `null` when the channel is outside the scope. `activate(rowId)`
resolves the row back to its own channel object. Opening the
guide mirrors the sidebar view (`applyInitialScope`): favorites stays
favorites, and the groups view opens on the group the sidebar's rail is
SHOWING — forwarded from `GroupsViewComponent.selectedGroupChange` through the
channel list container and `app-sidebar` into
`VideoPlayerComponent.selectedSidebarGroup` — because the user may have
browsed away from the playing channel's group before opening the guide. The
playing channel's group is the fallback, then `all`.

Guide mode is host layout, not an overlay: `VideoPlayerComponent.guideOpen`
hides the sidebar and the timeline, renders the guide, and CSS reflows the
untouched `app-web-player-view` into a 128 px docked strip
(`.content-container.is-guide`) beside `app-epg-guide-now-playing`; the strip
collapses to one 48 px line (`epg-guide:dock-collapsed`), which is also the
fixed height of the strip shown for an external MPV/VLC session — that one has
no video to reveal, so it hides the Collapse toggle (`collapsible=false`) and
writes no preference. Short screens also use the compact strip without
changing the saved dock preference. Nothing remounts, so playback and native-view Embedded
MPV bounds survive. While the guide is open the docked `.video-player` carries
`data-player-shortcuts-suspended`, which makes `ControlsShortcuts` (shared and
legacy player shortcuts alike) yield ↑/↓, Space, F and M to the guide's own
keyboard controller and close any open controls popover. The strip is a
compact mini player: `_epg-guide-dock.scss` hides every shared control except
a small play/pause; the full dock returns when the guide closes. Entry points: the workspace header action
(`m3u-epg-guide`), the command palette, the Guide button in the EPG panel's
toolbar (`openGuide` on both `EpgTimelineComponent` and `EpgListViewComponent`,
so the action survives the list-view setting) and the `G` key on the player
page.
The header action reports `disabled` whenever the guide cannot open, which
greys out the header button and disables its palette command instead of
offering a no-op. No channel has to play: the strip then asks for one (`idle`)
at the height the player will take, and the guide sits outside the channel
branches of the template so the first pick does not reset the grid. Player fullscreen, radio, recognised movies, switching to
another playlist and the PWA close or withhold it. `openGuide()` itself also
refuses while ANY element is fullscreen or a CDK dialog is open — the guide
mounts in the page flow, so it would be painted over and still swallow the
keyboard — and the `G` key additionally ignores a press raised inside a
`.cdk-overlay-pane`, `[role="menu"]` or `[role="dialog"]`, the same surfaces
the PageUp/PageDown zapping yields to. Inside the guide: single click on a row or an
"on now" card switches the channel and keeps the guide open, double-click or
Enter (or Space on a card) switches and closes, other cards open the programme dialog; ↑/↓ ←/→
navigate, I details, N now, PgUp/PgDn day, Esc close — the keyboard controller
ignores keys on any element matching its interactive-target selector
(inputs, buttons, menu/option items, links, editable content) unless that
element carries `data-epg-guide-grid`, which the guide's own channel cells and
programme card buttons set so that being a button does not shadow the grid's own
keys; the catch-up button beside a card does not carry it and keeps its keys.
Density (`epg-guide:density`, comfortable 60 px / compact 44 px), zoom
(`epg-guide:zoom`, 120–480 px per hour, default 240) and the "Only with EPG"
toggle (`epg-guide:only-with-epg`) persist in localStorage; coverage is loaded
for the whole scope so the toggle never hides rows as they scroll in. The
guide reads the EPG display offset itself: the day axis is display time, the
request window is converted with `epgProviderClockMs`.

The guide drops all loaded programmes and coverage when `channels()` gets a new
reference or `revision` moves, so a host must keep both still while nothing in
the guide changed. The playlist meta gets a new object on every recorded channel
play (`recentlyViewed`), so the M3U host derives the playlist id, the hidden
group titles and the favorite keys from it by content (`m3u-guide-stability.ts`):
switching channels asks for no coverage and no programmes. `revision` counts
`EpgService.epgDataRefreshed$` (an import, a manual mapping) after the channel
list's 2 s delay, so an open guide reloads once per burst and shows a new import
without a channel switch. It also moves at once with
`EpgRuntimeBridgeService.clearRevision`, so the programmes of a removed EPG
source disappear from an open guide. A row whose read failed is asked again when it scrolls
back into view. Rollback: `localStorage['m3u-guide:keep-programmes'] = 'off'`,
read when the player page opens, restores the reload on every meta change and
drops `revision` (remove within two releases).

**Backend contract**: `EpgGuideQueryService`
(`apps/electron-backend/src/app/events/epg-guide-query.service.ts`) supplies
the active guide and channel resolver to `EpgGuideQueries` from
`@iptvnator/shared/epg-store/queries`. Both IPCs use the same
`guideWindowCondition()` predicate. When the request
carries `sourceUrls` (portal hosts only; the M3U host never does), a row
qualifies if it belongs to one of those sources OR carries no source at all
(legacy pre-per-source-tracking data), never if it belongs to a _different_
source. Both reads cap the requested channel-key batch
(`EPG_GUIDE_MAX_CHANNELS_PER_REQUEST` = 100 for programmes,
`EPG_GUIDE_MAX_COVERAGE_KEYS_PER_REQUEST` = 2000 for the cheaper coverage
probe) and respond with exactly the trimmed, de-duplicated, cap-respecting
requested keys: a key cut by the cap is absent from the answer, never present
with an empty list, so a caller can tell "queried, nothing found" apart from
"not queried at all". An invalid window (bad instants, `fromMs >= toMs`, no
usable keys) returns `{}`/`[]` rather than throwing.

Coverage only feeds the "Only with EPG" toggle, so it must not hold up
programmes: the main process answers guide reads strictly in order.
`epg-guide-coverage-queue.ts` sends the scan one chunk at a time (2,000 keys, the IPC cap), starting one
microtask late so that the rows requested in the same block go first. A day,
scope or revision change and closing the guide drop the unsent chunks, and a
new scan waits for the old one's last chunk. The answer is applied once, after
the last chunk; until then, and after a failed chunk, coverage is unknown and no
row is hidden, so a guide opened with the toggle remembered as on starts
unfiltered. Sources with `deferredCoverage` (Xtream) keep sending all their
chunks at once, each reading its channels one after another. Rollback:
`localStorage['epg-guide:rows-first'] = 'off'`, read when the guide opens,
sends all chunks at once again (remove within two releases).

### External Player Request Headers

The built-in web players inherit the playlist-level custom
User-Agent/Referer through the Electron `webRequest` header override
(`set-user-agent` IPC: the playlist values form the session-wide override, the
active channel's `#EXTVLCOPT` values a stream-scoped one on top). External
MPV/VLC and the embedded MPV player make their own HTTP requests, so those
launches carry the headers in the payload instead:
`resolveExternalPlayerHttpHeaders()` in
`libs/m3u-state/src/lib/external-player-payload.util.ts` resolves each of
User-Agent/Referer/Origin independently — the channel's `#EXTVLCOPT` value
wins, the playlist-level value (import dialog / playlist settings) is the
fallback, and blank values count as absent. Every M3U external launch path
goes through it: the auto-launch and catch-up effects in `m3u-state`, the
manual MPV/VLC fallback in `VideoPlayerComponent`, and the embedded MPV
payload (`embeddedPlayback`). In the main process both players emit the same
header field list (`buildHttpHeaderFields`): a real `Origin: ...` header
(deduplicated against the custom headers map) plus every non-empty custom
header — MPV via `--http-header-fields`, VLC via per-input `:http-header=`
options in both the fresh-spawn and RC-enqueue paths. VLC additionally keeps
its legacy origin-as-Referer fallback when no Referer is set.

### DASH + ClearKey Playback

MPEG-DASH (`.mpd`) channels play through a Shaka Player _source engine_ inside
the existing built-in players — exactly like hls.js/mpegts.js. There is no new
player in settings.

**DRM data flow** (M3U module only; Xtream/Stalker have no DRM concept):

1. The playlist parser fork does not interpret `#KODIPROP:` lines, but
   preserves them in `item.raw` for **both** layouts: unknown lines between
   `#EXTINF` and the stream URL are kept as before, and since parser pin
   `v0.15.2-iptvnator.2` `#KODIPROP` lines placed _before_ the `#EXTINF` are
   buffered and attached to the **next** entry's `raw` in file order (Kodi
   semantics, case-insensitive prefix). Other stray `#` lines outside an open
   item are still dropped, matching upstream.
2. `extractDrmFromRaw()` (`libs/shared/m3u-utils/src/lib/kodiprop.utils.ts`)
   post-processes `raw` inside `createPlaylistObject()` — the single funnel
   for all four import paths (Electron URL/file import, refresh worker,
   web-backend `/parse`, client-side upload). It reads
   `inputstream.adaptive.license_type`, `license_key`, and the combined
   `drm_legacy` property. ClearKey key formats: `kid:key` hex (single or
   comma-separated), the W3C ClearKey license JSON, and a plain `{kid: key}`
   JSON map. Key components also accept Base64URL and ordinary Base64 (`+`/`/`),
   with or without padding; decoded keys and KIDs must remain exactly 128 bits.
   This includes JSON exports that use ordinary Base64 instead of the W3C
   Base64URL alphabet. Refresh an already imported source to replace a cached
   `drm.supported: false` result after a parser compatibility update.
   Unsupported license types (Widevine, PlayReady, license-server
   URLs, malformed values) are preserved as `supported: false` — never a
   throw.
3. The typed result lands on `Channel.drm` (`ChannelDrm` in
   `@iptvnator/shared/interfaces`), travels through
   `ResolvedPortalPlayback.drm` into `WebPlayerViewComponent`'s synthetic
   channel, and reaches the engine. Persistence is free for newly imported or
   refreshed playlists (playlist JSON blob / IndexedDB object). Playlists
   imported **before** the DRM feature carry no `drm` field yet, but the raw
   `#KODIPROP` block survived in the stored items — the M3U player page and
   collection `StreamResolverService.buildM3uPlayback()` fall
   back to `extractDrmFromRaw(channel.raw)` at playback time, so encrypted
   channels of pre-upgrade playlists work without a re-import. Favorites and
   Recently Viewed (playlist and global scopes) pass the same DRM metadata
   through `ResolvedPortalPlayback.drm`; an explicit stored DRM result,
   including `supported: false`, takes precedence over the raw fallback.

`UnifiedLiveTabComponent` applies the same M3U DASH routing to favorites and
recent selections: ArtPlayer keeps its Shaka engine; all other preferences
use HTML5/Shaka inline. This also applies to a resolved DASH catch-up URL and
does not change the saved player preference. Clear DASH needs this routing too.

**Engine selection and routing:**

- `ShakaVideoSession` (`libs/ui/playback/src/lib/shaka-engine/`) owns the
  engine: lazy `import('shaka-player')` on first use (the module is a separate
  lazy chunk, ~223 kB estimated transfer), `drm.clearKeys` configuration, and
  an operation queue + generation guard against channel-switch races. The DOM-free Shaka
  `5.3.8` public-error boundary lives in `libs/playback/util`; it version-locks
  its allowlisted
  severity/category/code values, emits only structured sanitized
  `PlaybackDiagnosticSource.Shaka` evidence, ignores recoverable error events,
  and treats a rejected load as terminal even if its final retry error retains
  recoverable severity. Raw messages and `error.data` never cross the boundary;
  only documented direct/nested `BAD_HTTP_STATUS` slots contribute HTTP
  status, and direct network request-type slots identify manifest, segment or
  license stages. A session-owned response observer adds safe advertised codec
  and DRM names from the already fetched DASH manifest; it never fetches extra
  data or retains license URLs, keys or the manifest body. Exact category/code pairs classify failures, while an
  ambiguous Manifest category or unknown pair remains an unknown diagnostic.
  The public streaming-startup code `5006` is retained exactly but keeps
  unknown stage/failure. Public DASH text-parser codes likewise retain their
  exact `TEXT` category/code but keep stage/failure unknown. A failed
  `Player.isBrowserSupported()` preflight also stays unknown rather than
  claiming container incompatibility. It carries only the enumerated,
  app-owned `PlaybackRuntimeSupport.ShakaBrowserUnsupported` marker — never a
  producer recommendation hint or engine payload. Clear DASH still offers
  configured external-player actions, while KODIPROP DRM keeps them disabled
  because those players never receive its keys.
  Channels with `drm.supported === false` emit a `DrmOrEncryption` diagnostic
  with a fixed safe detail string and without starting an engine.
- HTML5 player: the `dash` branch of `playChannel()` (source kind from the
  shared `resolvePlaybackUrlSourceKind()`). ArtPlayer: `customType.mpd` in
  `ArtPlayerSourceSession`. Shared-controls bridge:
  `WebVideoControlsSource` kind `'shaka'` + `WebVideoShakaControls`
  (audio/text tracks via the Shaka 5 API — selecting a text track shows it,
  `selectTextTrack(null)` hides).
- DASH channels always play inline (radio precedent): `isDashChannel()` gates
  `shouldShowInlinePlayer()`, the MPV/VLC auto-launch in `m3u-state` effects
  (`shouldAutoLaunchExternalPlayer()`), and the `playerOverride` passed to
  `app-web-player-view` — ArtPlayer stays ArtPlayer, every other configured
  player (Video.js without a DASH bridge, embedded/external MPV, VLC) falls
  back to the HTML5 player. External players cannot receive KODIPROP ClearKey
  configuration (VLC upstream feature request #29465).
- ClearKey EME works in stock Electron (`org.w3.clearkey`; no Widevine CDM
  required) — EME needs a secure context, which `file://` (packaged) and
  `http://localhost` (dev/PWA) both satisfy. Widevine/FairPlay are out of
  scope (castLabs fork + VMP signing).

**Testing:** offline VP9+Opus CENC fixtures in
`apps/web-e2e/src/fixtures/dash/` (generated with ffmpeg + Shaka Packager —
see the README there for why), e2e suites `web-e2e:src/dash-clearkey.e2e.ts`
(Chromium; the Angular service worker is blocked because SW-routed requests
bypass Playwright interception) and
`electron-backend-e2e:src/dash-clearkey.e2e.ts` (real ClearKey EME in
Electron).

## M3U Playback Mode

`isLikelyM3uVod()` in `libs/shared/m3u-utils` determines playback mode
independently of TMDB, `Settings.m3uVodDetails`, and the entry's name.
Video-file extensions (`mp4`, `mkv`, `webm`, and the existing movie-container
list) or exact `/movie/`, `/movies/`, `/vod/`, `/series/` pathname segments
identify VOD. Extension parsing honors the existing query-declared formats.
Episodes receive VOD controls even when movie metadata recognition excludes
their names. A group label or episode name alone is not playback evidence.
Radio and DASH retain their existing paths; ordinary HLS/TS and unknown URLs
without a VOD path start in live mode. No network probing is performed.
M3U entries opened from the unified collection use the same classifier when
setting playback mode.

**Films behind a channel-like URL.** A film delivered as HLS (`….ism/.m3u8`)
or without an extension cannot be told from a channel by its URL. Hosts mark
such a guess with `isLiveAssumed`, and the player corrects it:

- Every engine reports `finiteSource` in `PlayerTimeUpdate` when it knows a
  fixed end. hls.js and Shaka ask the manifest (hls.js gives live playlists a
  finite `duration`, so the number alone proves nothing); native files and
  Video.js need a finite duration at least 30 s beyond the buffer; Embedded
  MPV needs 60 s beyond it during the first minute, because mpv reports the end
  of what it has read as the duration of a live stream. mpegts.js never knows,
  so a raw `.ts` film without a VOD path stays live in the web players.
- `WebPlayerPlaybackEvents` stores the length in `FiniteStreamsService`
  (`@iptvnator/playback/data-access`): app session only, because URLs carry
  credentials. Media under two minutes is ignored; panels answer an
  unavailable channel with a short clip.
- `WebPlayerLiveAutoFormat`, the first stage of the view's source pipeline,
  then hands the engines the same payload with `isLive: false`. The stream
  reopens once, so mpegts.js, ArtPlayer and MPV's reconnect rules in the main
  process all start in the right mode. Later openings are VOD at once.
- Xtream and Stalker never set `isLiveAssumed`; their `isLive` is final.

`VideoPlayerComponent.embeddedPlayback()` is the mode owner for both the
ordinary M3U player and the movie detail host: a catch-up URL or positive VOD
evidence sets `isLive: false`. HTML5, Video.js, ArtPlayer and Embedded MPV
consume that existing flag without provider-specific changes. Actual seeking
still requires a usable duration and a seekable source. External MPV/VLC
launch payloads, session identity, headers, DRM and radio playback are unchanged.
Xtream and Stalker continue to determine their own playback modes.

Coverage includes the detection utility and M3U host specs, plus real seek
controls in `apps/web-e2e/src/m3u-movie-details.e2e.ts` using the local WebM
fixture with HTTP Range responses. The E2E matrix covers all three web players,
TMDB off, movie details off, details on, episodes and live/VOD transitions.

## Movie Recognition (VOD Detail View)

M3U playlists routinely mix live channels with movie FILES ("Movies"/"VOD"
groups, Xtream-derived exports). A recognized movie swaps the player + EPG
zone for the same two-state VOD detail shell the portals use, fed by TMDB
metadata. Works in both Electron and the PWA.

**Gate** (`VideoPlayerComponent.showMovieDetail`): the branch activates only
when ALL hold — the URL-shape heuristic recognizes the channel, TMDB
enrichment is enabled (`TmdbEnrichmentService.isEnabled()`), and
`Settings.m3uVodDetails` is not `false` (default on; the checkbox lives in
Settings → Metadata (TMDB) under the master toggle). The decision is
**synchronous** — layout is chosen at activation; the async TMDB lookup only
patches metadata into an already-mounted view, so a missed match never causes
a layout jump.

One exception: an entry whose URL looks like a channel switches to the detail
view once the player finds a length of at least ten minutes (`canBeM3uMovie`
still excludes radio, DASH, `/series/` and episode names). It does not switch
while the player is fullscreen, because replacing the player would end it, and
that film then keeps the player until another channel opens: a later switch
would restart it from the beginning.

**Detection** (`isLikelyM3uMovie` in
`libs/shared/m3u-utils/src/lib/m3u-vod-detection.util.ts`): a movie-file
container extension (`mkv`, `mp4`, `avi`, … — deliberately NOT `ts`/`m3u8`/
`m4s` which deliver live streams, and not `mpd` which has its own DASH path)
OR an Xtream-style `/movie/`, `/movies/`, `/vod/` path segment. Exclusions
fail toward today's live layout: `radio="true"`, DASH URLs, `/series/` paths,
and names carrying an episode marker (`S01E02`, `1x02`, "2 серия",
"Season 3" — the season word list is shared with the title normalizer).
Known accepted cost: "Star Wars: Episode 1" is skipped.

**Flow** (`m3u-vod-detail/` in `libs/playlist/m3u/feature-player`):

- `M3uVodDetailComponent` hosts `PortalDetailShellComponent` +
  `PortalInlinePlayerComponent`. **Watch-first**: clicking a channel keeps
  M3U zapping semantics — playback starts immediately, the About block
  renders below where the EPG zone would be; Escape/close reveals the Browse
  hero, Play re-enters watch. The hero back arrow is hidden (the channel
  sidebar next to the detail IS the navigation).
- The parent passes its already-built `embeddedPlayback()`
  (`ResolvedPortalPlayback` with headers/EXTVLCOPT resolved) plus its shared
  persisted `volume()`; the host forwards the same payload, whose `isLive`
  is already determined independently of metadata by the M3U parent. The
  payload's OBJECT IDENTITY is the player's
  source-application key (`createWebPlayerApplicationState` mints a new
  source revision for any new payload), so it must never depend on TMDB
  signals — folding the resolved title/poster in there restarted the movie
  the moment enrichment landed. Metadata lives in the hero/About
  presentation only.
- `PortalInlinePlayerComponent` gained an optional `volume` input
  (default `1`) for this host: the M3U player owns a persisted volume shared
  across its channels, while the portals keep the engines' own default. The
  parent re-reads that bus per channel AND on the host's `playbackStarted`
  output, because Browse → Play remounts the engine without a channel change
  and the engines only ever write to the bus.

**Coverage:** `apps/web-e2e/src/m3u-movie-details.e2e.ts` drives the workflow
against the real composition with a routed TMDB mock — recognition, async
metadata, the live-channel fallback, and the volume the remount must keep.

- `M3uVodMetadataService` (component-provided) calls
  `TmdbEnrichmentService.enrichMovie({ title: channel.name, year:
releaseTagYear(channel.name) })` — the resolver already normalizes titles
  and caches verdicts; the service only adds the release-year hint and a
  staleness guard keyed on `channel.id` so zapping mid-request drops the
  stale resolution.
- No TMDB match keeps the thin provider presentation (entry name + logo) in
  the detail layout rather than jumping back to the EPG view.
- External MPV/VLC users keep Browse: the m3u-state effects launch the
  external player on activation exactly as before, and
  `inlinePlayerAvailable=false` means the host never mounts an inline player.

**Out of scope (v1)**: series episode metadata (movie detection skips them;
episode playback still receives VOD controls when its URL qualifies), playback
position persistence for M3U movies, clickable cast chips (no
`actor/:personId` route in the M3U tree), and downloads.

## Interfaces

### Channel Interface

```typescript
interface Channel {
    id: string;
    url: string;
    name: string;
    group: { title: string };
    tvg: {
        id: string; // For EPG matching
        name: string;
        url: string;
        logo: string;
        rec: string;
    };
    epgParams?: string;
    timeshift?: string;
    catchup?: { type?: string; source?: string; days?: string };
    radio: string;
    http: {
        referrer: string;
        'user-agent': string;
        origin: string;
    };
    /** ClearKey DRM extracted from #KODIPROP lines (DASH channels). */
    drm?: ChannelDrm;
}
```

### Playlist State Additions

```typescript
interface PlaylistState {
    active: Channel | undefined;
    activePlaybackUrl: string | null;
    currentEpgProgram: EpgProgram | undefined;
    epgAvailable: boolean;
    channels: Channel[];
}
```

### EpgProgram Interface

```typescript
interface EpgProgram {
    start: string; // ISO string
    stop: string; // ISO string
    channel: string; // TVG ID
    title: string;
    desc: string | null;
    category: string | null;
    episodeNum?: string | null;
    iconUrl?: string | null;
    rating?: string | null;
}
```

## Routes

Routes live in `libs/playlist/m3u/feature-player/src/lib/m3u-workspace.routes.ts`
(`createM3uWorkspaceRoutes()`), nested under the workspace shell:

```
/workspace/playlists/:id            # M3U player (redirects to .../all)
/workspace/playlists/:id/favorites  # Favorites collection view
/workspace/playlists/:id/recent     # Recently viewed collection view
/workspace/playlists/:id/:view      # Video player with channel list view
```

## Adding New Features

### To add a new view to channel list:

1. Create component in `channel-list-container/new-view/`
2. Accept inputs: `channels`, `channelEpgMap`, `progressTick`, `shouldShowEpg`, `activeChannelUrl`
3. Emit `channelSelected` output
4. Add to parent template and imports

### To add EPG-related features:

1. Use `EpgService` for data fetching
2. Subscribe to `channelEpgMap` signal for current programs
3. Dispatch `EpgActions` for state updates

### To modify favorites behavior:

1. Dispatch `FavoritesActions.updateFavorites` for toggle
2. Dispatch `FavoritesActions.setFavorites` for reordering
3. Dispatch `FavoritesActions.hydrateFavorites` only when copying values that
   were already read from persistence into NgRx
4. Effects persist the two user-mutation actions; hydration is reducer-only

### XMLTV source lifecycle

On desktop the first XMLTV import moves the guide into a
[profile-local SQLite file](../../libs/shared/database/README.md#desktop-xmltv-cache).
The parser worker keeps channels and programmes in file-backed temporary
tables until the complete stream passes validation and supplies at least one
channel. The temporary database uses 16 KiB pages and a 2 MiB page cache.
A full parser batch of 1,000 listings takes four bound inserts. Each batch
computes the two timestamps once per row before filtering invalid ranges.
The final partial group uses the same upsert
one row at a time. Invalid times are filtered and repeated keys keep
the last payload and the last nonempty end. The worker memoizes at most
4,096 short timestamps per import and uses the shared date parser for every
cache miss.
Each new cache key is copied so a short attribute cannot retain its input
chunk. The worker limits the V8 young generation to 16 MiB for the transient
XML objects. This is independent of SQLite's file-backed staging tables.

After SAX confirms a complete `</programme>` directly inside `<tv>`, the
worker can read consecutive simple XML 1.0 listings from the same chunk.
The match must start at the current cursor and cover the entire listing.
The attributes may be ordered `start, stop, channel` or `channel, start, stop`.
Both orders allow an omitted `stop`, represented by an empty string. Invalid
nonempty stops still go through SAX. The unqualified empty tags `<desc/>`
and `<category/>` produce one empty value each. Omitted fields produce none.
After the title and optional description and category, the worker accepts
one optional self-closing icon with a simple `src`, one optional
`episode-num` with a `system` attribute, then an optional rating.
Entities, other field layouts, split records and XML 1.1 stay with SAX.
Within a run of matched records the worker reuses the previous normalized
end only when the next raw start matches the full stop including its offset.
Both paths use the same validation, batch and progress rules. Compact dates
with numeric offsets can use native ISO parsing through day 28. The strict
parser checks month ends to prevent rollover of invalid dates.

With at least 10,000 staged programmes the worker drops the dedicated
guide's single-column channel and source indexes inside the publication
transaction. Each requires an exact match for both the original definition
and the range index starting with the same column. The next large import
with `IPTVNATOR_DISABLE_EPG_FAST_IMPORT=1` recreates the short indexes.
Freed pages stay available for reuse. For an empty guide the worker builds
the remaining standard secondary indexes after insertion. The unique
programme key stays in force. Cancellation rolls back all index changes.

Before publication the worker reads deduplicated intervals directly from
the staging index in pages of 1,000. The last sequence in each page points
to the full key (channel, start instant, title) for the next seek. This
keeps tied starts across pages without copying the intervals into another
table. The worker merges touching and overlapping intervals, preserves gaps
and checks cancellation between pages. Start-only listings do not extend
coverage.

During publication SQLite streams each source in staging sequence order
through one `INSERT … SELECT`. A connection-local, direct-only SQL function
checks cancellation after every 1,000 staged rows. Progress
still advances every 10,000 rows even if the entire source is unchanged.
Triggers on `epg_programs` can make SQLite buffer the input before writing.
With such triggers the worker keeps separate statements of up to 1,000 rows
and checks cancellation between them.

The cache writer reads the profile's archive settings through a temporary
catalogue attachment. It detaches the catalogue before publication. Both
archive retention and metadata restoration seek each successive channel
using the source and channel prefix of `idx_epg_programs_source_time_range`.
Older databases without this index fall back to `SELECT DISTINCT`.
When refreshing or clearing a source the worker ranks surviving metadata
once per affected channel. All five fields come from that snapshot. Without
a snapshot the channel keeps its ID as the display name and uses the first
remaining programme source, falling back to the current source.

On a source-aware cache the worker records expired, overlapping and
rescheduled listings in a file-backed temporary table keyed by action,
staging sequence and cached ID. A zero sequence denotes a missing incoming
row. For 1,001 to 8,388,608 staged listings, two connection-local, direct-only
SQL functions record and check unchanged rows using one bit per sequence
(up to 1 MiB). Outside this range unchanged rows use the same file-backed
table as the other actions. Each publication attempt rebuilds both sets.

When no matching programme changes its end, the upsert omits `stop`
from the update clause so payload edits leave the three end-time indexes
alone. If up to 10,000 rows change their end and other rows also need
writing, the worker updates those rows and their metadata first by cached
ID. The ordered insert still visits those keys to preserve AUTOINCREMENT
behavior. Its payload guard skips the second update. Larger groups and
changes consisting entirely of reschedules use the full upsert.
New rows always include their end. Legacy timestamp spellings,
ambiguous ends, an old index or an intervening cache commit select the full
reconciliation path, including updates to `stop`. If every
staged programme matches, the worker skips the programme upserts only
after rechecking `main.data_version` under the write lock. Channel refresh,
expiry, overlap removal, cancellation checks and progress still run.
Metadata, aliases, freshness, archive changes and programmes commit in one
IMMEDIATE transaction on the guide file. Parse failures, cancellation and
failed writes leave the previous guide visible. Closing the connection
discards all temporary rows.

An HTTP 200 with a bounded strong ETag records the tag, the digest of the
final URL, programme counts and the archive cutoff in the publication
transaction. Conditional GETs still validate every hop. Only a hop with
the same URL receives `If-None-Match`. A matching 304 updates freshness
without parsing XML or touching programmes. A different archive boundary
or overlapping channel ownership requires a full response for archive
expiry and last-writer reconciliation. A failed or cancelled publication
retains the previous tag. Clearing a source also clears its tag.
Source reconciliation uses indexed seeks to enumerate programme owners
without scanning each listing on the main thread.

Every XMLTV `<display-name>` is stored as a source-scoped channel alias in
`epg_channel_names`; `epg_channels.display_name` remains the primary name. The
alias table is created by the normal additive database initialization, and each
successful source replacement replaces only that source's aliases. A guide
already imported before this table existed must be refreshed or reimported to
recover its alternate names. Name-based EPG lookup indexes both primary names
and aliases and retains distinct XMLTV IDs when an alias is shared.
UTF-8 decoding retains partial code points across decoded stream chunks. Progress
counts describe staged rows, not visible rows; success is sent only after commit
and connection close. An empty feed remains an error. Channel-only feeds keep
the existing replacement semantics.
Before publication the worker builds per-channel coverage in file-backed
temporary tables by merging only overlapping or adjacent incoming programmes.
Uncovered listings remain available, including listings from channels omitted
by the refresh and feeds with channels but no programmes. An omitted channel's
snapshot retains its last known name for that source until its cached listings
expire. It carries no freshness timestamp. Archive expiry uses the source retention window
(seven days by default) and the cached start in UTC and prunes rows with unparseable starts for the
refreshed source. Listings are replaced only when they overlap the incoming
coverage for the same source and channel. Listings present under the same
deduplication key use the existing metadata upsert, which skips unchanged rows.

Import, archive expiry and guide queries share timestamp normalization for
legacy values. It supports minute-precision compact XMLTV, numeric offsets and
the fixed abbreviations recognized by the renderer, including EST and EDT.
Legacy unpadded numeric offsets such as `GMT+1` are normalized to UTC.
Balanced parentheses after an explicit zone leave the offset intact,
including multiple or nested labels.
Missing offsets mean UTC. Validated ISO times with UTC and numeric offsets use
SQLite's native conversion. Invalid calendar dates cannot extend cached coverage.
Programmes with invalid timestamps are skipped. A programme with an omitted stop
remains searchable by its start and supplies no replacement coverage. Search
returns unusable end times as missing. Search
orders programmes with valid starts by the same normalized UTC timestamps as
the guide. Before applying the result limit, search collapses equivalent
starts for the same title, channel and source, preferring a valid end. The SQLite expression index on normalized
starts lets search stop at the result limit for indexed timestamp formats.
A dedicated read-only worker runs search and checks the index's null entries for
formats that need the legacy parser. At startup, caches with up to 10,000 rows
can get the index when SQLite has space and the writer lock is available.
For caches without the index, search samples the raw start index up to the
requested limit to bound the first read-only page and includes legacy spellings
and timezone offsets. If that page does not fill the limit, search streams the
remaining candidates in timestamp order in one scan.
After filling the limit, search checks for timed copies only for the selected
listings with missing ends at the final start instant.
The guide coverage probe stops at the first qualifying programme per channel.
Search results use the saved channel name
from each programme's source, falling back to the global channel name when no
source snapshot exists. A start-only programme's cached
end remains available unless a timed replacement overlaps it, including when
the feed still lists a programme beyond the normal archive expiry. Refresh resolves
equivalent cached starts on the same listing, including old ISO values without
a zone or with a compact offset, and updates those rows with canonical UTC times.
Duplicate cached keys for the same instant are consolidated. When the feed
lists only the start, the latest usable end outside incoming coverage wins.
On older databases, publication resolves coverage before enforcing the
source-aware unique index. A failed publication rolls back the index upgrade.
A cached listing with no usable end is matched at its start. It stays available
in gaps and on repeated imports that still list it. Coverage uses the last
dated listing for each channel, start instant and title. Later start-only copies
can update the metadata without erasing that coverage.
Timestamps use the renderer's truncated millisecond precision, so fractional
seconds cannot cross a coverage boundary when SQLite compares them. UTF-8 decoding
retains partial code points across decoded stream chunks. Parsing reports the
raw programme count, while saving and completion report the deduplicated
staged count. Success is sent only after commit and
connection close. A feed with no channels remains an error.

Temporary storage grows with the staged data in addition to cache and WAL
space. The temporary page cache is capped at 2 MiB. During publication
other guide writers wait, while catalogue writes and guide reads continue.
`epg_programs` has no full-text index:
programme search matches substrings with LIKE, and the `epg_programs_fts`
table earlier releases maintained through triggers was never read, so
startup drops it. WAL readers
continue seeing the preceding committed guide. A terminated worker inside the
transaction rolls it back; once SQLite commits, the new guide is valid. Source
removal and Clear All still retire generations and await confirmed worker exit
before deleting rows, including when termination races publication. Import publications
remain serialized by `EpgWorkerService`; do not bypass its shutdown barriers.

`epg-import-atomicity.spec.ts` exercises the real parser worker and native SQLite,
including a termination barrier after a full publication batch, retry, source
freshness, and archive retention. `epg-import-atomicity.e2e.ts`
covers renderer IPC errors, retry and removal during staging. `epg.e2e.ts`
asserts that Refresh All and Clear All observe staging progress while live rows
remain unchanged; batch progress must never be used as a live-row-count barrier.

Electron treats `Settings.epgUrl` as the committed global source list. Removing
an input is a draft edit; only a successful IndexedDB write authorizes source
reconciliation. A storage write failure restores the previous in-memory EPG
URLs. If subsequent cache cleanup fails, the saved URLs remain authoritative,
the settings form remains retryable and shows the existing EPG cleanup failure
message rather than claiming settings storage failed. Electron settings and
external-player paths still mirror the committed values after a cleanup failure;
a failed storage write never mirrors them. Ordinary settings saves
compare normalized source sets and skip reconciliation when they are unchanged,
so unrelated preferences do not depend on cache cleanup. An explicitly edited
EPG array requests reconciliation even when the committed URLs already match
(for example retrying a failed cleanup); removing a row marks that array dirty,
and only successful saving clears it. Startup reconciliation always runs.

`SettingsStore` normalizes saved global XMLTV sources on load. It accepts a
single legacy string and skips non-string or blank entries while keeping
local guide paths. The startup refresh and channel rows read this list from
the store.

`EpgSourceSettingsService` waits for `PlaylistsService.getAllPlaylists()` (which
performs the legacy playlist migration) before invoking `EPG_RECONCILE_SOURCES`.
Startup includes an empty global list and does not prune after a failed settings
read. Main verifies the completed migration flag, reads every enabled M3U
`epg_urls` list and unions them with the saved globals. Invalid ownership metadata
aborts pruning. Detected-but-disabled sources and Xtream/Stalker provider EPG are
not global XMLTV owners. No source-discovery or provider matching policy changes.

Reconciliation finds old sources in XMLTV channel, programme and per-source
metadata tables, plus queued imports. It
retires their generations before waiting for workers to exit, then uses the
`EpgWorkerRuntime` source-clear protocol. The runtime owns worker bootstrap and
shutdown; `EpgWorkerService` owns source generations and serialization, while
`runEpgFetch` owns each import’s message/timeout/exit lifecycle. Successfully cleared request candidates are forgotten
without resetting their generation fences; failed cleanups remain retryable.
Main-process and parser-worker diagnostics use `epgLogger`, applying shared
secret redaction and omitting complete URLs from error messages, nested request
data and redirect details. Error logs allowlist name/message/code/status/cause
and discard transport objects (which can contain relative request paths and raw
HTTP headers). XMLTV providers can put credentials in arbitrary path
segments or query keys; progress IPC and caller errors retain their original
values, while logs keep operation labels, counts and error codes.
Same-URL clears are serialized and replacement imports await the outstanding
clear, so an older cleanup cannot erase a newly re-added source. Source cleanup
also awaits the in-flight fetch promise when an error/timeout has already removed
the worker from the lookup but its termination is still pending.
Clear All retires every import generation, including queued batches, pending
freshness reads and local-file permission prompts. It gates new imports, stops
writers and awaits their actual exit (including imports already settling after
an error) before starting the database clear worker. Failed shutdown rejects the
clear and remains retryable. A `CLEAR_COMPLETE` message confirms the database
operation only: both global and source-clear IPC wait for confirmed worker
shutdown before acknowledging success. If that shutdown fails, the clear rejects
and the retained worker must stop successfully before a retry or import can start.
Existing source clears finish before the global
clear; later source clears and fetches wait behind it. Overlapping global clears
share the same operation while retiring requests queued since the earlier call.
A late local-file approval cannot restart a retired import or delay cache clearing.
All imports share one admission queue across IPC requests and ordinary batches,
including Refresh All's separate per-source requests. A batch can offer the next
remote URL to the queue without opening a local permission prompt early.
When a remote guide on the isolated cache starts saving at least 100,000
staged programmes, one other remote source can download, parse and fill its
private temporary tables. The first worker still owns publication until
shutdown. The successor waits for writer permission before checking shared
channels on a 304, comparing the archive or writing any live rows. While it
waits only the first worker's progress watchdog runs. If preparation fails
or is cancelled early, later imports still wait for the original writer.
A failed shutdown must be retried successfully before publication.
`IPTVNATOR_DISABLE_EPG_FAST_IMPORT=1` keeps imports sequential. Same-URL
requests share their queued or active import. Local-file authorization happens
before admission, so an open prompt holds no import slot. Each queued request
retains its original generation: source cleanup and Clear All retire it before
admission, without waiting for queued work or pending prompts to finish.
Explicit Refresh bypasses both persisted 12-hour freshness and the session cache;
normal background fetches retain those shortcuts. Refresh still shares an active
same-source fetch and preserves trust options, local-file authorization and source
retirement checks. Once that fetch has emitted completion or failure, a new
Refresh waits for its worker shutdown and starts a replacement instead of reusing
its terminal result. Concurrent retries share the replacement; a clear during
shutdown retires it. Failed worker shutdown must succeed before another import
can write, and a failed retry reports an error rather than leaving progress queued.
Fetch admission checks shutdown after local-file authorization, immediately before
creating the worker. Source clears apply the same strict shutdown barrier even
when the previous import or clear has already settled. Both paths recheck after
every wait, so a newly pending shutdown cannot be bypassed while another worker
is stopping; generation retirement still cancels imports waiting at this barrier.
Stopping an active import for source cleanup also enters the shared runtime
shutdown registry. Imports of other sources therefore wait for that stop or fail
if it cannot complete, while overlapping source/global clears share its promise.

Every removed source emits generation-scoped cancellation before cleanup starts,
including retained actionable errors whose workers have already finished. Retired
queued/running imports also cancel their own generation. Retry waits for source
reconciliation and rechecks the same error row; trust-setting continuations and
old dismissal timers cannot affect a removed or replacement row. Progress rows disappear without reporting routine worker termination as an import failure. Programmes are deleted by source; a globally keyed
channel is retained while another source still has programmes or channel metadata.
The additive `epg_channel_sources` table is created during database initialization
and records each imported source's name, logo, URL and timestamp. A per-channel
`write_order` advances inside the import transaction (including upserts and
refreshes), so restoration picks the latest surviving writer even when timestamps
collide or the clock moves backwards. Freshness still uses wall-clock timestamps.
Existing ledgers gain the column with zero for unknowable historical order. Before removing
source provenance, cleanup restores affected global channels from a surviving
snapshot, including when the legacy channel owner differs from the removed
metadata writer. Metadata-only owners survive another source's refresh or removal.
Refresh marks existing snapshots for that source as archived before writing the
current channel metadata. It uses cached programme provenance before expiry
to locate legacy channels that need metadata restored. Active snapshots take
precedence over archived names during restoration and when channel names match
within the requested sources, including names that differ only by case.
Exact schedule name lookups use indexed snapshot and global names to narrow the
candidate list before resolving the name effective in each source.
When requested sources share an XMLTV ID, lookups of that ID also prefer
active metadata. An archived snapshot remains available in its own scope.
If the last active source is removed, an archived source can restore its name.
Snapshots with no remaining programmes are pruned on refresh. Clear-all removes
the snapshots too. Freshness only reads timestamps from active snapshots, so an
archived-only or legacy source is refreshed on its next import check. No legacy snapshot is guessed from global
channel metadata: its last writer may differ from its recorded owner. Affected
legacy channels without a surviving snapshot retain programmes with a neutral
XMLTV ID label, no logo/URL and no freshness timestamp until reimport. Historical
metadata with no remaining source provenance cannot be selectively reconstructed. Manual mappings are preserved and can
resolve another retained source sharing that channel ID. Legacy programmes with
unknown (`NULL`) ownership are conservatively left alone; the existing database
initialization backfill handles rows whose channel still identifies their owner.

Renderer reconciliation fences lookups before its first asynchronous step.
Imports wait for serialized reconciliation (including playlist migration), then
filter against its committed owner set. Completion increments the data revision again
and cancels earlier lookup
subscriptions, clears program caches and the selected M3U guide, and refreshes
Xtream selection and visible channel previews, plus Stalker manual mapping
overrides and bulk guides. A delayed startup import is
started only if its source still belongs to the reconciled configuration; its
completion observer is installed after settings initialization. Provider EPG
continues through its existing APIs. Playlist refresh is not EPG cache cleanup.

## Desktop source health

The source switcher and Sources rows share `SourceHealthService` in portal
shared data access. Electron checks Xtream account info, Stalker account/profile
facts through the existing session, and the first 64 KiB of M3U URL responses.
An M3U success describes the playlist URL, not every channel. Local files and
text imports have no network indicator. PWA retains its existing Xtream path.
Lists read one status per source through `SourceStatusService`, which falls
back to the last conclusive result kept by `SourceHealthHistoryService`
(localStorage, by playlist ID: state, check time, the start of a failing
run, the check's cause and a 32-bit fingerprint of the checked connection;
no URL or credential). A result kept for an edited address or account is
ignored, and the next check starts the history over. Deleting a source or
resetting the library clears its entry. The Sources page keeps every
library source checked while it is open (`keepSourcesChecked`), so a status
filter never hides the sources it is waiting for. The choice between several
copies of a title reads the same status, see
[which source a title opens in](tmdb-metadata-enrichment.md#which-source-a-title-opens-in).
See the [UI guidelines](iptvnator-ui-guidelines.md#network-source-indicators-electron).

Checks are demand-driven, never a startup readiness barrier: four at a time,
two per origin, shared between surfaces. Known results remain visible during
refresh (60-second evidence TTL, 15-second uncertain-result TTL). Background
requests have a five-second first attempt. On timeout they rejoin the queue for
one fifteen-second attempt with a fresh request ID, without publishing the
first timeout. Queued manual checks run ahead of passive retries. A manual
check can share the background retry, but its fifteen-second deadline includes
the time already spent waiting. Cancelling one consumer leaves the request
running only while another consumer still needs it. M3U streams are
destroyed on completion, limit, error or cancellation,
including when a provider ignores Range. Every intermediate redirect stream is
closed before the next hop is validated or requested. Header/TLS and validated redirect
policies are the same as playlist downloads. No playlist contents are replaced.
Indicator effects do not track coordinator cache reads, so publishing a result
does not restart or cancel the request. Xtream health replies stay request-local
in the Electron renderer adapter: failures reject with their serialized message,
and successful checks do not broadcast catalog response events. When newer account evidence arrives
during a probe, both the cache and the waiting caller retain that newer result.

Account-disabled/expired evidence is separate from authorization errors,
network failures and connectivity-guard pauses. The Xtream probe asks up to
three actions, and two failures open the guard: the refusal of the third does
not replace the failure before it, or a dead portal would stay "unknown".
Only explicit account evidence
is eligible for automatic cleanup selection. Live snapshots are session-only.
Committed SQLite connection edits and deletions publish inventory events that
invalidate pending evidence, including deferred explicit retries. Retry now explicitly
resets the portal guard; ordinary checks do not. Credentials and response bodies
are never included in indicator text.

Explicit source-health checks retain their deadline while queued, including
background jobs promoted by Retry. Expired queued checks resolve without opening
a transport or recording a source failure. Cancellation and admission clear the
queue timer.

### Desktop inactive-source cleanup

Sources > Clean up inactive sources scans every network source, independently
of page filters. The dialog uses the shared health queue with fresh checks;
only explicit account expiry/disablement is preselected. Uncertain network,
HTTP, content and authorization failures require manual selection. Local files
and text imports are excluded. Sources with active external playback, import,
refresh or deletion are skipped; identity, presence, current health and busy
state are checked again before each deletion. The shared header refresh action
tracks its M3U source ID through completion, independently of source-row state.
All shared delete actions reserve source IDs in `SourceActivityService` until
persistence and cleanup settle, including header-switcher deletion. Closed
external-player sessions and failures without a live process are not busy; the
canonical `isLiveExternalPlayerSession` predicate governs that protection.
Startup auto-refresh reserves source IDs in `SourceActivityService` until its
fetch settles. Batch persistence also skips rows deleted while a refresh was
running, and only surviving writes trigger scoped EPG fetches. Shared refresh
actions refuse IDs reserved by deletion; singular refresh persistence also
rejects missing rows inside the write queue, so late results cannot recreate them.
Evidence older than five minutes
is refreshed and requires another confirmation.

`SourceCleanupService` is dialog-scoped. User deselection survives rechecks;
recovered sources leave the candidate list. Newer uncertain evidence clears an
automatic selection and requires an explicit checkbox choice before deletion. Deletions run sequentially through
`PlaylistDeleteActionService` and the serialized `PlaylistsService` write queue.
The latter owns the single worker invocation and awaited cleanup hooks.
`PlaylistActions.playlistRemovalCommitted` updates NgRx and clears scoped EPG
request keys without a second storage deletion. Legacy request-style
`removePlaylist` still owns its persistence effect.

Stopping or destroying the dialog (including history navigation) finishes the
current source before stopping the queue; committed
work is not rolled back. Results distinguish failed deletes from successful
deletes with follow-up cleanup warnings. The UI does not resurrect a deleted
row after a cleanup failure. Downloaded files are not removed. The dialog's
confirmation covers deletion of the source and associated favorites, history
and playback positions; no deletion happens on merely opening the dialog.
The standalone Xtream PWA clears the source's playback positions and pending
position restore receipt in the same local write, including while offline.

## Opening playlists from the operating system

Electron only: a `.m3u`/`.m3u8` path passed
on the command line, opened through a file association, or delivered by macOS'
`open-file` event is normalized to an absolute path in the main process
(`apps/electron-backend/src/app/services/playlist-open-request.ts`) and queued there. The renderer
(`apps/web/src/app/services/playlist-open-request.service.ts`) subscribes to the
`OPEN_FILE` push **before** calling `announcePlaylistOpenListener`, which is
what makes the main process flush. `OPEN_FILE` is the only way out of the
queue, and a request stays there until the renderer confirms receipt via
`acknowledgePlaylistOpenRequest` — `webContents.send()` returns before the
listener runs, and a reload or dead render process keeps the `WebContents`
alive, so a successful push is not proof of delivery. Anything unacknowledged
is replayed to the next renderer that announces itself. The renderer
imports them on a single promise chain so a burst arrives in a deterministic
order. The listener stays on the startup path, but the file-import service
loads through the app's `playlist-file-import.ts` adapter only after a valid
request arrives. Receipt is acknowledged before that asynchronous load; a
failed load logs its redacted cause, shows the usual file-open error and does
not poison the queue or prevent the next request from retrying. The root
injector reuses the same import service as the file picker and drop zone. `addPlaylist$` in
`libs/m3u-state` uses `concatMap` (not `switchMap`)
for the same reason: each action carries a different playlist, so a newer add
must never cancel an older one's write, EPG fetch and navigation. The import
itself reuses the normal file path
(`updatePlaylistFromFilePath` → `PlaylistActions.addPlaylist`), so persistence,
playlist-scoped EPG, and the navigation to the new playlist all behave exactly
like a dialog import.

The OS-level registration that makes those paths reachable is
`fileAssociations` in `electron-builder.json` — one entry per extension, each
with its own `mimeType`. Electron Builder derives all three platform
registrations from it: macOS `CFBundleDocumentTypes` (which is what makes
`open-file` fire from Finder), the NSIS registry entries, and, on Linux, the
desktop entry's `MimeType` plus `/usr/share/mime/packages/iptvnator.xml` for
deb/rpm/pacman. Two traps: it assigns the derived `MimeType` _after_ spreading
`linux.desktop.entry`, so declaring `MimeType` there is silently overwritten and
must not be used; and it appends `%U` to `Exec`, so Linux file managers hand
over percent-encoded `file://` URIs rather than paths —
`createPlaylistOpenRequest` decodes them before the extension check. `%U` is
also the _plural_ exec code, so a multi-file selection arrives as one launch
with one argument per file; `extractPlaylistOpenRequestsFromArgv` returns all
of them and `enqueueAll` queues the batch, because stopping at the first match
would silently drop the rest of the selection. Adding an exec code to
`linux.executableArgs` would suppress the `%U` but also pass that code to the
app as a real argument, so it is not an option.


## Optional shared favorites

The [self-hosted favorites contract](pwa-self-hosted.md#favorites-synchronization)
keeps M3U URL-based membership: duplicate URLs share a favorite. Version 1 hashes
the exact URL and resolves legacy IDs through the local catalog, without title or
tvg-id inference. Explicit favorite actions use the optional composition bridge;
source/refresh writes never infer uploads from playlist snapshots. A profile
switch marks membership unknown per source until its projection hydrates; heart
buttons and favorite reorders remain disabled while the catalog stays playable.
The scope-verified authoritative inventory also restores readiness for every
included source, so a settled all/groups route needs no navigation or catalog
reload after a profile switch. A failed inventory or route projection read leaves
membership unknown; it never hydrates a verified empty favorites list. A catalog-only
recovery cannot enable hearts until a successful personal projection arrives.
Original local
favorites remain available for preview/import. Unmatched references remain
unresolved; switching profiles does not transplant memberships or queued actions.
The dashboard uses the same favorite projection while the composition bridge is
active; its SQLite resolved-channel shortcut contains Default membership and is
only authoritative when that bridge is inactive.
An optimistic favorite change can reach the dashboard before its SQLite write.
The confirmed M3U membership notification advances that source's cache revision
and reloads mounted dashboard favorites; reads from before that acknowledgement
cannot refill the cache or rail with stale results. Other sources keep their caches.
A playlist read captures the profile before it joins the write queue. If the
profile changes during favorite or history projection, the active M3U route
retries the read before publishing channels or favorites. The all/groups route
preloads the favorite-edit handler before mounting the channel list, so its first
offline edit never depends on a new JS download after the viewer presses the heart.
A failed preload does not reject playlist navigation or playback. The favorite
effect retains its existing persistence-error handling when the handler remains
unavailable.


## Optional shared recently-viewed history

The [history consent](pwa-self-hosted.md#recently-viewed-synchronization) keeps
exact URL-based membership and resolves received hashes against this source's
current channel catalog. Duplicate URLs share one history entry; names, tvg-id and
random local channel IDs do not establish a match. A refused profile history
confirmation is handled without updating Default metadata or raising an unhandled
playback promise; subsequent confirmations remain usable. Queued history writes
capture the profile generation before joining the playlist queue, so an A→B→A
round trip cannot revive an earlier confirmation. Playback-confirmation ownership
is captured before waiting and retired with its source/profile generation, including
a switch away and back. Legacy rows remain
local until explicit preview/import; URL and credential-bearing metadata do not
travel through the history API.
Received and newly confirmed rows recover artwork, XMLTV identifiers/names and
group labels from the matched local channel; these fields remain device-local.
