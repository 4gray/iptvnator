# SQLite DB Worker

This document covers Electron's writable database worker and the read-only
EPG workers that reuse its bundle.

Related:

- [Category Management](./category-management.md)
- [Workspace Shell](./workspace-shell.md)

## Summary

- Main retains lightweight download handlers and EPG coordination. Programme
  search and current-programme batches run on separate read-only workers.
  The XMLTV parser/import worker has its own bundle.
- A dedicated long-lived database worker now handles the slow Xtream and
  playlist database operations that were freezing the UI.
- Renderer APIs stay stable. The main change is that progress and long-running
  state now flow through a request-scoped `DB_OPERATION_EVENT` contract instead
  of a single global progress event.

## Goals

The worker cutover addresses three concrete problems:

1. Main-process UI stalls during large SQLite operations.
2. Xtream import progress events were global and unsafe for concurrent jobs.
3. EPG and non-EPG writers needed shared SQLite concurrency settings so they
   can coexist without `SQLITE_BUSY` regressions.

## Current Ownership

### Renderer and preload boundary

These files own the renderer-facing database service and stable Electron
bridge:

1. `libs/services/src/lib/database-electron.service.ts`
2. `apps/electron-backend/src/app/api/main.preload.ts`

### Main-process runtime wiring

These files own worker lifecycle and IPC bridging:

1. `apps/electron-backend/src/app/services/database-worker-client.ts`
2. `apps/electron-backend/src/app/events/database/category.events.ts`
3. `apps/electron-backend/src/app/events/database/content.events.ts`
4. `apps/electron-backend/src/app/events/database/playlist.events.ts`
5. `apps/electron-backend/src/app/events/database/xtream.events.ts`
6. `apps/electron-backend/src/main.ts`
7. `apps/electron-backend/src/app/startup/database-worker-prewarm.ts`

### Worker runtime

Native SQLite imports in worker operation modules must stay type-only. The
worker connection resolves the constructor after registering unpacked module
paths and passes it to standalone-profile reads. An eager import prevents the
entire packaged worker from starting, even when no server is connected.
`database-worker-packaged.spec.ts` covers startup, source metadata and read-only
standalone import with SQLite available only under `app.asar.unpacked`.

`DB_GET_STANDALONE_SOURCES` reads the retained standalone database read-only
for explicit server import. Connectivity also passes `countOnly: true` to
count playlist rows without loading documents or sending credentials to the
renderer. The worker opens that separate file without
changing/migrating it, maps historical column names through the shared playlist
codec, and closes it after the read. The active server-profile connection is
unaffected. Source projection writes/deletes use the existing worker playlist
operations and retain server source IDs.

These files own the worker protocol and the SQLite work itself:

1. `apps/electron-backend/src/app/workers/database-worker.types.ts`
2. `apps/electron-backend/src/app/workers/database.worker.ts`
3. `apps/electron-backend/src/app/workers/database.worker-connection.ts`
4. `apps/electron-backend/src/app/workers/worker-runtime-paths.ts`

### Database operation and support modules

Keep SQL-heavy logic here so the worker entry remains a thin dispatcher:

1. `apps/electron-backend/src/app/database/operations/category.operations.ts`
2. `apps/electron-backend/src/app/database/operations/content.operations.ts`
3. `apps/electron-backend/src/app/database/operations/playlist.operations.ts`
4. `apps/electron-backend/src/app/database/operations/xtream.operations.ts`
5. `apps/electron-backend/src/app/database/operations/favorites.operations.ts`
6. `apps/electron-backend/src/app/database/operations/recently-viewed.operations.ts`
7. `apps/electron-backend/src/app/database/operations/playback-position.operations.ts`
8. `apps/electron-backend/src/app/database/operations/content-metadata.operations.ts`
9. `apps/electron-backend/src/app/database/operations/title-match.operations.ts`
10. `apps/electron-backend/src/app/database/operations/tmdb.operations.ts`
11. `apps/electron-backend/src/app/database/operations/epg-mapping.operations.ts`
12. `apps/electron-backend/src/app/database/operations/title-sources.operations.ts`
13. `apps/electron-backend/src/app/database/operations/vod-source-pin.operations.ts`
14. `apps/electron-backend/src/app/database/operations/storage-usage.operations.ts`

Focused helpers in the same directory keep the operation modules and dispatcher
small:

1. `content-search.util.ts`
2. `title-token-glob.ts`
3. `operation-control.ts`
4. `performance-phase-capture.ts`
5. `xtream-content-operation-steps.ts`

Worker operations use the shared table contract in
`libs/shared/database/src/lib/schema.ts`, imported by worker code through
`@iptvnator/shared/database/schema`.

## Worker Architecture

### Request flow

1. Renderer `DatabaseService` calls the stable preload API, such as
   `window.electron.dbSaveContent`.
2. The preload invokes an IPC channel owned by the focused event modules under
   `apps/electron-backend/src/app/events/database/`.
3. `ipcMain.handle(...)` builds a payload and delegates to
   `DatabaseWorkerClient`.
4. `DatabaseWorkerClient` owns one long-lived `worker_threads` worker and
   correlates requests with a generated `requestId`. The worker is started
   ahead of the first request (see [Startup prewarm](#startup-prewarm)); a
   request that finds none starts one.
5. The protocol reaches the worker dispatcher, which obtains the worker
   connection and delegates SQL work to an operation module using the shared
   schema.
6. The worker sends back either:
    1. `ready`
    2. `event`
    3. `response`
7. The main process resolves the IPC request and forwards worker events back to
   the originating renderer process.

`requestId` and `operationId` have different scopes:

1. `DatabaseWorkerClient` generates a fresh `requestId` for every request. It
   correlates worker `event` and `response` messages with the pending main-side
   transport request and is not renderer-visible operation state.
2. A renderer supplies an `operationId` for tracked long-running work. Progress
   events and cooperative cancellation use that stable identity across the
   renderer, preload, main process, and worker.

### Startup prewarm

`bootstrapDeferredEvents()` ends with `prewarmDatabaseWorker()`
(`app/startup/database-worker-prewarm.ts`), which calls
`DatabaseWorkerClient.prewarm()` on the writable worker. The thread then
starts and evaluates its bundle while the renderer loads, instead of inside
the renderer's first read. Rules that keep this a pure timing change:

- The worker opens SQLite on its first request only
  (`getWorkerDatabase()`), and every request still waits for the main-process
  schema in `handleWorkerRequest()`. A prewarmed worker therefore holds no
  file handle while `initDatabase()` or a startup recovery runs.
- A worker takes the parental lock state of the moment it is created, so the
  call stays after `bootstrapParentalLockEvents()`, which sets the state a
  renderer that has not announced itself must get.
- `prewarm()` never throws and reports nothing: a start that fails is
  attempted again by the first request, which carries the error as before.
- Only the writable worker is prewarmed. The EPG search and "now playing"
  workers need the open database's file path and still start with their first
  request.

`IPTVNATOR_DISABLE_DB_WORKER_PREWARM=1` starts the worker with the first
request again (kill switch, remove in 0.29). Numbers:
[startup work before the first card](performance-journeys.md#startup-work-before-the-first-card).

### Why one long-lived writer

- It avoids worker startup cost on every search/delete/import.
- It centralizes failure handling and restart behavior.
- It mirrors the existing EPG worker approach without multiplying writable
  SQLite owners.

EPG programme search reuses the worker bundle with a separate read-only
connection. Long scans leave the writable worker available for its own requests.
The search worker opens the file from the initialized main SQLite connection.
It keeps that profile during disconnect, even after the profile selector is
cleared for relaunch.

When the final search result lacks an end time, the lookup for a timed copy
keeps the lowest matching row ID. `ORDER BY +p.id` preserves integer order
while allowing the planner to seek by source and channel. Plain rowid order
can make SQLite scan all listings for a source to satisfy `LIMIT 1`.

"Now playing" for a channel list (`GET_CURRENT_PROGRAMS_BATCH`) runs on a
second read-only worker of the same kind, `epgReadWorkerClient`, as the
operation `DB_GET_CURRENT_EPG_PROGRAMS`. It is separate from the search worker
so a short lookup never queues behind a search scanning the guide. Main still
resolves manual channel mappings first, then sends the resolved ids; the
operation has no renderer channel of its own. On the main-process connection
this read blocked the window for its whole duration (10,000 channels over 1.5
million programmes: 349 ms; through the worker the main thread stalls 4 ms).
If the worker cannot answer or its query fails, the handler reads on the main
connection (the worker runs the service with `onFailure: throw`), and
`IPTVNATOR_DISABLE_EPG_READ_WORKER=1` forces that path (kill switch, remove
after 0.27).

For unscoped current programmes the dedicated reader uses
`idx_epg_programs_time_range` when available. It can check `stop` in the
index before looking up the full row. Without planner statistics a newly
migrated guide can otherwise use the deduplication index and visit every
historical row in the start range. The reader checks the schema once per
connection. The indexed query first excludes out-of-window canonical UTC
strings. It still checks normalized instants, including offset and legacy
timestamps. It ranks active rows by start and title within each channel,
keeping the latest valid end and its metadata for duplicate slots before
applying the channel limit. Source-scoped reads and legacy catalogues keep
planner selection.
`IPTVNATOR_DISABLE_EPG_FAST_IMPORT=1` also restores planner selection here.

EPG source settings read the oldest retained programme through
`DB_GET_OLDEST_EPG_PROGRAM_STARTS` on the search worker instead: unlike the
short "now playing" lookup, that scan can walk a large source, so it must not
queue ahead of guide lookups or run on the main thread. The detail badge is
advisory, so a failed worker read returns no date rather than falling back to a
main-thread scan.

Explore's "On air" (`DB_FIND_EPG_AIRINGS`) runs there for the same reason: it
scans up to 300,000 programmes of the next days and indexes their titles.
The Sports lab (`DB_FIND_SPORTS_GUIDE`) runs there too: it reads the
programmes of up to three days plus a week of context and the saved live
channel lists, inside one read transaction, and returns no source address.

`EpgQueryService` therefore takes its connection as a constructor argument and
must not import `database/connection`: the worker bundle would load the
main-process connection module. `epg-query.main.ts` owns the main instance.
Both workers accept only the operations in `EPG_READ_WORKER_OPERATIONS`, and
the writable worker rejects them. Any SQL function a moved query needs
(`epg_fold_channel_key`, `xmltv_legacy_epoch`) must be registered on the worker
connection too; `database-worker-packaged.spec.ts` runs the lookup in a real
worker with a non-ASCII key.

### Shutdown on quit

Quit and the source-server relaunch close the writable worker with
`DatabaseWorkerClient.drainAndShutdown()`, never with a bare terminate.
It waits up to `DB_WORKER_DRAIN_TIMEOUT_MS` (2 s) for every request the client
already accepted, including one still waiting for worker readiness and a write
sent while the drain runs (the renderer's `pagehide` flush of a held resume
position). Then it posts `close`, so the worker closes SQLite and checkpoints
the WAL, and terminates it after `DB_WORKER_CLOSE_TIMEOUT_MS` (1 s) at the
latest. Requests after that are rejected instead of starting a new worker.
`shutdown()` still stops the worker at once. Quit discards pending read-only EPG
searches and current-programme lookups without waiting for their workers, so
those reads cannot delay the writable worker's drain.

`app/startup/quit-teardown.ts` holds the first `will-quit` while
`shutdownDeferredServices()` drains. The windows are already closed, so the
close guard and the `quitAndInstall()` path see nothing new.
`QUIT_TEARDOWN_TIMEOUT_MS` (4 s) caps the database wait. An active Cloudflare
setup session releases its temporary credentials in parallel with a separate
30 s deadline. Quit resumes as soon as both tasks settle or reach their
respective deadlines. The teardown stays on
`will-quit` because the close guard can still cancel a quit at `before-quit`.
A request that misses the budget is cut off between transactions, never
inside one: a single-transaction write is lost whole, while a batched write
(for example `writeXtreamContentValues()`, which commits per batch) keeps the
batches it committed. `quit-write-durability.e2e.ts` relaunches on the same
profile to check both writes.

### Packaged worker bootstrap

Packaged Electron builds do not load worker scripts and native modules from the
same place:

1. worker scripts live under `Resources/dist/apps/electron-backend/workers`
2. unpacked native modules live under one of the approved
   `app.asar.unpacked/.../node_modules` locations

Both the EPG worker and the DB worker now share the same runtime helper:

1. `resolveWorkerRuntimeBootstrap(...)` for main-process worker launch
2. `loadNativeModuleFromSearchPaths(...)` for worker-side native module loading

The helper uses `process.resourcesPath` as the primary packaged base and keeps
`path.dirname(app.getAppPath())` only as a fallback.

## Worker Message Contract

The worker contract lives in
`apps/electron-backend/src/app/workers/database-worker.types.ts`.

### Core message types

1. `DbWorkerRequestMessage`
2. `DbWorkerResponseMessage`
3. `DbWorkerEventMessage`
4. `DbOperationEvent`

### Opt-in request performance capture

`IPTVNATOR_PERF_WORKER_PROFILING=1` adds development/test-only performance
metadata to each database-worker response. It is disabled by default and must
stay disabled for production launches.

Each enabled request gets a fresh event-loop-delay histogram and records:

- `requestReceivedEpochMs`, `workStartedEpochMs`, `workEndedEpochMs`, and
  `histogramFlushedEpochMs`
- `responsePostedEpochMs`, sampled after profiling finalization and immediately
  before the worker posts the response to main
- worker-thread CPU user/system microseconds from `process.threadCpuUsage()`
- event-loop utilization across the exact work interval
- event-loop-delay max/p95/p99 from the request's own histogram
- fixed invalid or unavailable reasons whenever a metric cannot be attributed

Histogram arming waits until the histogram has a sample; flushing waits for its
sample count to advance after work ends. Both waits use condition-based timer
polling. Arming permits the two poll turns that `monitorEventLoopDelay()` needs
before its first sample, then applies the 50 ms elapsed deadline; it always
stops by the 50-poll ceiling. Flushing has no poll floor and stops after 50 ms
or 50 polls. The waits have separate caps, and timer scheduling may overshoot
wall-clock time. A timeout or profiling API failure never replaces the business
response: timestamps and any independently available CPU/ELU metrics remain
valid, while event-loop delay is `null` with a fixed reason.

The long-lived database worker still executes concurrent requests without a
profiling queue. If captures overlap, every overlapping response carries
`invalidReason: "overlapping-database-worker-requests"` and all attributable
CPU, ELU, and event-loop-delay values are `null`. This avoids assigning shared
worker activity to one request while preserving normal worker concurrency.
`responsePostedEpochMs` remains a separate response boundary: the initial M3U
benchmark subtracts it from main's response receipt to attribute the
database-worker-to-main structured-clone proxy without folding that interval
into worker execution.

Initial M3U import profiling requires exact operation-specific phase pairs:

- `DB_UPSERT_APP_PLAYLIST`: `serialize.playlist`, then `sqlite.write`. The
  first covers playlist JSON serialization; the second covers the SQLite
  upsert and its autocommit. A save that arrives as text (below) reports the
  same pair; the worker's parse of the text comes before both and belongs to
  neither.
- `DB_GET_APP_PLAYLIST`: `sqlite.read`, then `deserialize.playlist`. The first
  covers the awaited single-row SQLite select; the second covers
  `parseAppPlaylist`, including JSON parsing and persisted-field hydration.
  The two-part read (below) reports the same pair: its select also cuts the
  channels out of the document, and its `parseAppPlaylist` sees the rest.

Missing, partial, reordered, or cross-operation phase sequences fail closed.
Markers carry item counts only and do not scan or copy the payload to compute
profiling metadata. The import creates no indexes, so there is no separate
index/transaction-commit phase. Across the upsert and GET requests, the formal
benchmark reports renderer-to-main, main-to-database-worker,
database-worker-to-main, and main-to-renderer structured-clone proxies; their
explicit sum is `ipcStructuredCloneProxyMs`. See
[M3U Playlist Module Architecture](./m3u-playlist-module.md#initial-url-import-performance-benchmark-electron)
for the complete cross-process attribution.

The same request envelope exposes count-only Xtream database phases for these
operations:

- `DB_GET_CATEGORIES`: `sqlite.categories.read`
- `DB_SAVE_CATEGORIES`: `normalize.categories`, then
  `sqlite.categories.write-transactions`
- `DB_GET_CONTENT`: `sqlite.content.read`
- `DB_SAVE_CONTENT`: `sqlite.content.category-map-read`, then
  `normalize.content`, then `sqlite.content.write-transactions`
- `DB_CLEAR_XTREAM_IMPORT_CACHE`:
  `sqlite.xtream-cache-clear.write-transactions`
- `DB_SEARCH_CONTENT`: `sqlite.search.query`, then `normalize.search-rank`
- `DB_DELETE_XTREAM_CONTENT`:
  `sqlite.xtream-delete.collect-user-data`, then
  `sqlite.xtream-delete.write-transactions` (with `retainRows` the pair is
  still emitted, with zero items: the rows stay for the saves to merge into)
- `DB_DELETE_PLAYLIST`: `sqlite.playlist-delete.collect-ids`, then
  `sqlite.playlist-delete.write-transactions`

Read and query phases cover the exact awaited Drizzle query. Normalization
phases cover the existing synchronous transforms. The content-write phase is
one aggregate pair around every row-budgeted transaction, cancellation
checkpoint, and progress callback; it is not an exact measurement of SQLite
commit time. Cache clear similarly uses one aggregate pair around the content
group transactions and the single category statement, including their
JavaScript overhead. A zero-category cache clear still emits one pair with
`itemCount: 0` and performs no extra SQL.

The Xtream-delete collection span includes its ordered category, favorite,
recently-viewed, and per-category content-count work. Its `itemCount`
deliberately counts only content and category deletion candidates (the summed
per-category counts plus the category rows); favorite, recently-viewed, and
hidden-category user data is timed but is not added to that count. The
matching write count uses the same deletion-candidate definition.
Playlist-delete collection counts the favorite, recently-viewed, and
playback-position rows, the summed content counts, and the category rows.
Download rows are intentionally excluded: they own local offline files
independently of the source playlist and survive source deletion, with
provider handoff disabled while that source is absent. The write count adds
the final playlist row. Both write spans include every cooperative checkpoint,
committed transaction, progress callback, and, for playlist deletion, the
final playlist-row autocommit; they are not exact SQLite commit-time
measurements.

Successful end markers carry only row/item counts. Error or cancellation still
closes the active phase without metadata and preserves the original error.
Disabled profiling passes no adapter into the operations, so it performs no
phase-event or metadata-callback allocation. Worker concurrency, SQL,
transaction boundaries, progress ordering, and cancellation checkpoints are the
same with and without profiling. `DB_GLOBAL_SEARCH` is deliberately not
instrumented: it interleaves queries and ranking across sources, so these
single-query phases would be misleading.

### Shared history sidecar

`DB_HISTORY_LOCAL` is a fixed read/compare-and-swap request, verified against the
selected instance in main and validated again in the worker. Its additive history
sidecar stores the projection, local-only choices and pending operations together.
It does not write the legacy recently-viewed table or its recovery journal.
Expected serialized bytes are captured before invoking renderer mutation logic.

### Cache history recovery

The internal `xtream-history-recovery:` keys in `app_state` register Xtream cache
recovery through `DB_SET_APP_STATE`. Registration atomically captures live history
and newly available archived entries. Native history mutations update that journal
in their own transactions, including removal tombstones and explicit clears.
`DB_ADD_RECENT_ITEM` accepts an optional confirmation timestamp so a delayed
write preserves playback order. An older confirmation cannot replace a newer
timestamp for the same row. Global and per-playlist indexes order ISO and
legacy SQLite timestamps chronologically without rewriting existing rows.
`DB_RESTORE_XTREAM_USER_DATA` replays the current journal in one transaction so a
watch or removal cannot be overwritten between replay chunks. This transaction
contains saved history only; catalog writes keep the row budgets below. For live
entries the journal remembers the provider category so replay can prefer the
original copy of a channel listed in multiple categories. If that copy is gone,
a single match can take its place. The renderer acknowledges the journal after
deferred state completes, and source deletion removes its journal. Explicit
backup import resets it before replay.

### Catalog write batching

Catalog deletes and inserts commit in row-budgeted transactions rather than
per 100 rows (#1292, `catalog-deletion.ts`). Every commit flushes the FTS5
trigram pending buffer into a new segment, re-appends the dirty pages of each
`content` index to the WAL, and about every 4 MB of WAL runs an fsync-ing
auto-checkpoint, so a 300k-row playlist committed in 100-row batches cost
3,000 commits and roughly 2 GB of WAL traffic where one transaction writes
140 MB. One giant transaction is not the alternative: the worker serves other
requests only between awaits, cancellation is cooperative between commits, and
the main-process and EPG-worker connections give up after their 5 s
`busy_timeout` while a write transaction holds the lock.

- `CONTENT_ROWS_PER_TRANSACTION` (10,000) is the budget for both directions.
  The title index scatters the rows of a commit over the whole library, so
  every commit rewrites most of its pages and fewer commits write less. In a
  library of 1.2M rows the longest commit took 1.0 to 1.15 s on the cloud VM,
  against 0.86 s for 5,000 rows when statements were built per row; at
  20,000 rows it took 1.4 s for an import only 12% faster.
- Deletes never materialize row ids in JavaScript. The worker reads content
  row counts per category from the two covering indexes
  (`countContentRowsByCategory`), packs consecutive categories into groups
  within the budget (`groupCategoriesByRowBudget`; a category larger than the
  budget forms its own group and is deleted whole — the largest real ones,
  around 45k rows, still commit in well under a second), and issues one
  `DELETE FROM content WHERE category_id IN (...)` per group. Categories are
  then removed with one statement over the ids captured by the collection
  step — never a playlist-wide predicate: the worker serves other requests
  between commits, so a newer import of the same playlist may have created
  categories an older refresh must not erase. Playlist removal is the one
  place that scopes by playlist id, for favorites, recently-viewed,
  playback-position and category rows alike, since its final playlist-row
  delete cascades the same set. `deleteCategoriesWhere` runs its filter
  through `requireScopedFilter`, which refuses the `undefined` an empty
  `and()` yields, since `.where(undefined)` would be a full-table delete.
- Inserts and changed rows travel as sets (`xtream-content-rows.ts`): up to
  5,000 rows per statement go to SQLite as one JSON text that `json_each`
  unpacks, so no statement is built or bound per row. Rendering multi-row
  `VALUES` through Drizzle took a third of a large import, and the title index
  flushes its buffer once per statement. A changed row that keeps its title
  leaves the title out of the `UPDATE`, because naming the column re-indexes
  it. On the cloud VM, importing 100,000 movies took 10.0 s before and 5.0 s
  after in a library of 400,000 rows, 12.0 s and 6.8 s in one of 1.2M, and a
  refresh with 30% new ratings 5.8 s and 1.4 s.
  `IPTVNATOR_DISABLE_XTREAM_SET_WRITES=1` restores the statements
  built per row; remove the switch by 0.29.0.
- Category imports use at most 1,000 rows per `INSERT` to stay below SQLite's
  bound-parameter limit. All statements remain in one transaction, preserving
  provider order and rolling back earlier batches if a later batch fails.
  Startup live refresh checks the source connection, opt-in, catalog selection
  and previous refresh date in the transaction that resets its import marker.
  If any condition changed, invalidation returns before collecting or deleting
  rows. Startup refresh reuses the prior row ID of each retained provider
  category from that source. New categories use the SQLite sequence. Startup
  refresh persists the current provider position so sorting by server order
  continues to match the response. Older rows use the insertion order.
- A cold content save persists its type's `importing` marker before committing
  any content rows. Failure to persist the marker prevents all content writes;
  only the import owner records completion after the save succeeds.
- For deletes, progress `current` is the sum of the `changes` SQLite reports
  and `total` is the summed pre-count. For inserts, `current` counts the rows
  handed to `INSERT ... ON CONFLICT DO NOTHING` and `total` is the number of
  normalized values, so a conflict-skipped duplicate still counts as
  progress — it is a progress figure, not a row count. Either way a
  checkpoint runs before every commit, so a cancel lands between commits
  exactly as before.

Formal initial-import comparison also requires both request-scoped captures in
every measured run to have coherent event-loop delay, event-loop utilization,
and worker-thread CPU values with no unavailable or invalid reason. Summary
validity records the exact expected and valid request counts; nullable metrics
remain in raw results but cannot be silently omitted from comparison
distributions.

The formal Xtream benchmark launches every iteration with a fresh temporary
profile. On that cold profile, the renderer can request the persistent database
worker while the main process is still initializing the shared SQLite schema.
The harness treats only `database is locked` and `no such table` during its
pre-measurement readiness checks as this startup race. It closes the failed app,
confirms that its Electron process exited, removes that profile, and permits one
relaunch with another fresh profile. Unrelated failures are never retried,
unconfirmed teardown or profile cleanup is fatal, a second readiness failure is
fatal, and the measured import, refresh, delete, cancel, or background-UI
operation still has exactly one attempt. Each successful iteration persists
`startup-evidence.json` for immediate diagnostics and also binds the attempt
count and fixed retry reason into the receipted `result.json` process identity.
The validated identity is copied into `summary.json`, so comparison output
cannot hide startup instability.

The main-process benchmark samples the database worker's V8
`used_heap_size` and `external_memory` independently. Raw output includes a
valid-sample count for each metric. A peak is numeric only after at least one
finite, non-negative isolate sample; otherwise it is `null` with a fixed
unavailability reason. An initialized zero is never used as evidence of a
successful sample. Formal initial-import comparisons require valid peak
samples from exactly one database worker in every measured run. Worker RSS is
not available per thread and remains part of the separately reported Electron
main-process RSS together with native and SQLite memory.

### Opt-in post-GC heap capture

The same `IPTVNATOR_PERF_WORKER_PROFILING=1` opt-in enables a development/test
one-shot `performance:collect-post-gc-heap` request. The benchmark transfers a
dedicated `MessagePort`; the database worker accepts the request only while no
request performance capture is active, calls exposed `globalThis.gc()`, reads
its own V8 isolate through `v8.getHeapStatistics()`, posts one result, and
closes the port. Production launches do not expose GC or send this request.

The response is a strict XOR: either a non-negative
`postGcHeapUsedBytes` with a `null` reason, or a `null` heap with a fixed
unavailability reason. Disabled profiling, a busy worker, unavailable GC, and
capture failure all fail closed without changing the database operation or
terminating the worker. The performance launcher supplies
`--js-flags=--expose-gc` to Electron itself; worker `execArgv` remains
untouched.

The main-process benchmark selects exactly one current-generation database
worker, waits for its final sampling call, stops its CPU profile, performs the
explicit-GC probe, and only then takes an optional diagnostic heap snapshot.
Profile or snapshot failure cannot overwrite an already captured post-GC
value. Capture stop closes a synchronous cutoff before awaiting profile or
snapshot work. A database request after that cutoff cannot restart sampling;
it records `database-worker-activity-after-cutoff` and invalidates the result.
Missing, multiple, busy, timed-out, or malformed worker captures remain raw
nullable outcomes and make a database-applicable measured run invalid for
comparison. A scenario cancelled before its database phase reports the worker
metric as not applicable rather than manufacturing an idle database request.
Before a measured generation, the M3U benchmark persists and validates its seed
capture, then atomically rolls a clean stopping cutoff into the next active
generation. This closes the otherwise unobservable gap between separate
stop/start calls: pre-rollover requests remain late and fatal, while
post-rollover requests are attributed to the new generation.

### Progress event contract

The worker now emits request-scoped events with:

- `operationId`
- `operation`
- `playlistId`
- `status`
- optional `phase`
- optional `current`
- optional `total`
- optional `increment`

Current shipped operation names:

1. `save-content`
2. `delete-xtream-content`
3. `restore-xtream-user-data`
4. `delete-playlist`
5. `delete-all-playlists`

All five are tracked. Save content, delete Xtream content, restore Xtream user
data, and delete playlist are cancellable. Delete all playlists deliberately
uses `cancellable: false`: its renderer-visible progress is tracked, but a
cancel request does not interrupt it. Like a single source delete, it leaves
the `downloads` table and its archive-finalization proofs alone.

The event is forwarded to the renderer as `DB_OPERATION_EVENT`.

Progress events are throttled in the worker
(`operation-progress-throttle.ts`): at most one `progress` event per
operation every 100 ms, with the rest coalesced into the next emitted one —
latest `phase`/`current`/`total`, summed `increment`, so a consumer adding
increments still reaches the same count. The first report of a phase, a
report that reaches its `total`, and the pending report of a phase that is
being left are never held back, and a pending report is flushed before the
terminal `completed`, `cancelled`, or `error` event. Consumers must therefore
not assume one event per committed transaction.

### Cancellation contract

Long-running Xtream and playlist operations now support best-effort
cancellation.

Renderer requests cancellation via:

1. `DB_CANCEL_OPERATION`
2. `window.electron.dbCancelOperation(operationId)`
3. `DatabaseService.cancelOperation(operationId)`

If a worker operation is canceled:

1. the worker emits a final `cancelled` event
2. the request rejects with an `AbortError`
3. the UI clears its busy state without treating the operation as success

Cancellation is cooperative and lands between commits: a checkpoint runs
before every row-budgeted transaction (see "Catalog write batching"), and
already committed SQLite batches stay committed. For an operation's busy
lifecycle, only the terminal
`completed`, `error`, or `cancelled` event settles UI state. The UI may set a
separate cancel-requested flag immediately so the cancel action cannot be
clicked twice while it waits for the authoritative terminal event.

A cancelled source delete (`delete-playlist`) keeps the source, so the order
of its commits is chosen for what a cancel leaves behind
(`playlist-delete.operations.ts`). Before the first catalog commit it records
favorite identity evidence and sets `xtream-import-status:*` to `importing`
for every type that has categories, keyed or not (a catalog imported before
the keys existed reads as `idle`, a usable cache). That is the marker an
interrupted import leaves, so the next startup's bootstrap clears and
re-imports a partly deleted catalog instead of showing it as complete; until
then the running renderer keeps the catalog it already loaded. Content then goes in row-budgeted
category groups, then the categories. Favorites, playback positions, the
remaining history and the playlist row are deleted together in one final
transaction after the last checkpoint. Favorites survive their content with
`content_id` NULL and are linked again when the re-import completes;
positions are keyed by provider IDs. Recently viewed rows cascade with their
content, so a cancelled source loses its watch history, as an interrupted
import does; keeping it would need the refresh flow's pending-restore record.

With the exact `IPTVNATOR_PERF_WORKER_PROFILING=1` opt-in, receipt of a cancel
for a correlated active request also emits a
`performance-cancel-received` worker diagnostic containing only safe
operation/request IDs and its epoch. The functional cancellation flag is set
first, this receipt remains distinct from the later authoritative
`cancelled` event, and `DatabaseWorkerClient` ignores it without settling or
exposing the pending request. Disabled profiling performs no receipt clock or
transport work, and `DatabaseWorkerClient.cancel()` remains fire-and-return.

With `IPTVNATOR_PERF_CAPTURE=1` and `IPTVNATOR_PERF_COUNT_SQL=1`, the worker
connection also counts the SQL statements it executes and posts `performance-sql-statements` messages that
carry only a positive count, never SQL text or bound values. Counts are
coalesced per microtask and flushed before every other worker message, so a
response never overtakes the statements that produced it.
`DatabaseWorkerClient` adds them to the main-process `main.sqlStatements`
counter and settles nothing. Statements are counted by wrapping the
execution methods of better-sqlite3's `Statement` prototype and the
connection's `exec`, not through the `verbose` callback: a callback makes
better-sqlite3 expand every statement's SQL, which made bulk inserts two to
four times slower. Counting still adds a JavaScript call per row of a bulk
insert, so it needs `IPTVNATOR_PERF_COUNT_SQL` on top of the capture flag:
only the launch journey sets it, and the import benchmarks that run with the
capture flag measure unwrapped statements. A call that throws is not counted, which matches the SQL
trace for statements that fail before execution. One `exec` call counts as
one statement, so initialization passes one statement per call; the
historical-upgrade test enforces it. The main process counts its
own shared connection the same way (`services/main-sql-statement-count.ts`,
through the shared library's connection observer). Without the flag both
connections are opened unchanged. See
`workers/database-worker-sql-statement-count.ts` and
[performance journeys](performance-journeys.md).

## Renderer Contract

The preload bridge keeps the existing database methods but adds scoped worker
events.

Preload subscriptions forward renderer payloads without exposing the privileged
Electron IPC event. Each returned unsubscribe function removes only its own
listener. The legacy import-progress cleanup removes its registered progress
listeners while retaining modern `onDbOperationEvent` observers on the shared
channel, including across repeated cleanup and resubscription.

`apps/electron-backend/src/app/api/main.preload.lifecycle.spec.ts` verifies
subscription ownership, payload-only callbacks, legacy progress filtering,
preservation of failed results and IPC rejections, and independent cancellation
acknowledgement/import settlement, with renderer tracing both on and off.

### Important preload APIs

1. `onDbOperationEvent(callback)`
2. `dbSaveContent(playlistId, streams, type, operationId?)`
3. `dbDeleteXtreamContent(playlistId, operationId?)`
4. `dbRestoreXtreamUserData(..., operationId?)`
5. `dbDeletePlaylist(playlistId, operationId?)`
6. `dbDeleteAllPlaylists(operationId?)`
7. `dbCancelOperation(operationId)`
8. legacy compatibility:
    1. `onDbSaveContentProgress(callback)`
    2. `removeDbSaveContentProgress()`

`DatabaseService.saveXtreamContent(...)` now generates an `operationId`,
subscribes to `onDbOperationEvent`, filters by that `operationId`, and only
falls back to the legacy progress API if the newer event channel is missing.

It sends catalog items reduced to `XTREAM_CONTENT_STREAM_FIELDS`
(`libs/shared/interfaces/src/lib/xtream-content-stream-fields.ts`), the fields
`toXtreamContentValue` stores. Provider items carry much more (plot, cast,
trailer), and every item is cloned twice on the way: renderer to main, main to
worker. For 200,000 synthetic movies the two clones drop from about 544 ms to
245 ms including the projection, and the payload from 166 MB to 43 MB; live
items have few extra fields and gain little. An import that reads a new item
field must add it to that list: `content-stream-projection.spec.ts` imports
whole and projected items and fails when the stored rows differ. Rollback:
`localStorage['xtream-import:project-content-fields'] = 'off'` (remove within
two releases).

`DatabaseService` also owns:

1. `createOperationId(...)`
2. `cancelOperation(operationId)`
3. `isDbAbortError(error)`

## Migrated Operations

The worker owns heavy non-EPG SQLite paths and portal state operations that
would otherwise block Electron main.

### Deliberate direct-main exceptions

Lightweight work that coordinates main-process runtime or remains
EPG-specific is not migrated incidentally:

1. `apps/electron-backend/src/app/events/database/downloads.events.ts` keeps
   small download-row reads/writes beside native dialogs, filesystem cleanup,
   and the main-process download runtime.
2. `apps/electron-backend/src/app/events/database/epg-db.events.ts` keeps the
   EPG programme-search IPC handler.
3. `apps/electron-backend/src/app/events/epg-fetch.service.ts`,
   `apps/electron-backend/src/app/events/epg-mapping.service.ts`, and
   `apps/electron-backend/src/app/events/epg-query.service.ts` keep EPG
   freshness orchestration, mapping and guide connection selection in Electron.
   The shared store owns the SQL. EPG parsing and import stay in the dedicated
   worker.

Do not move these paths as part of unrelated database work. Reassess the
boundary if a handler becomes heavy enough to block the main process.

### Categories

1. `DB_HAS_CATEGORIES`
2. `DB_GET_CATEGORIES`
3. `DB_SAVE_CATEGORIES`
4. `DB_GET_ALL_CATEGORIES`
5. `DB_UPDATE_CATEGORY_VISIBILITY`
6. `DB_RECOVER_XTREAM_CATEGORY_IDS`
7. `DB_READ_STANDALONE_CATEGORY_SELECTION`

The last two requests require the connected instance and its active database
profile in main. ID recovery only updates evidence outside a catalogue
merge. A null raw ID can be recovered with a unique provider ID and exact
name. An empty string records conflicting evidence until a complete reimport.
A changed witness invalidates retained content IDs. Recovery never prunes the
catalogue. The standalone reader uses a fixed read-only database path in the
worker. It verifies both accounts and returns only category IDs, names and
visibility for [desktop import](category-selection.md#importing-desktop-xtream-choices).

### Content

1. `DB_HAS_CONTENT`
2. `DB_GET_CONTENT`
3. `DB_GET_CONTENT_HEAD`
4. `DB_SAVE_CONTENT`
5. `DB_GET_CONTENT_BY_XTREAM_ID`
6. `DB_SEARCH_CONTENT`
7. `DB_GLOBAL_SEARCH`
8. `DB_GET_GLOBAL_RECENTLY_ADDED`

`DB_GET_CONTENT` (`content-list.ts`) returns one source's saved rows of a
content type: live in row order, movies and series newest first, equal
`added` values newest row first. `content` has no source column, so the
query names the join order itself: `FROM categories CROSS JOIN content`
makes the source's categories the outer loop, and the read costs the rows it
returns. Left to the planner, the join started from
`idx_content_type_added (type)` and walked that type's rows of every source.
A 60,000-movie source in a library of 900,000 rows took 878 ms on a 4-core
Linux VM and takes 229 ms now (20,000 series: 233 ms and 72 ms; 20,000 live
channels: 57 ms either way). `content-list.sqlite.spec.ts` holds the row
order and the join order on real SQLite. Restart Electron with
`IPTVNATOR_DISABLE_SOURCE_FIRST_CATALOG_READ=1` for the type-first read;
remove the switch after 0.28.

`DB_GET_CONTENT` takes an optional `{ text: true }` from the renderer and
then answers `{ rowsText, count }` (`XtreamContentTextRead`,
`libs/shared/interfaces/src/lib/xtream-content-text-read.ts`): the same rows
as one JSON array, built in the worker with `JSON.stringify`
(`contentRowsAsText`), and how many there are. A list of row objects is
copied row by row three times on its way to the page: by the structured
clone from the worker to the main process, by the one from the main process
to the window, and by the context bridge between the preload and the page.
For 60,000 movies those copies took about 0.55 s of a 1.06 s read; the same
rows as 22 MB of text cross in about 0.05 s and the page parses them in
0.045 s.

- Same bridge method, IPC channel and worker operation with one more
  argument (`dbGetContent(id, type, { text: true })`), so traces, the preload
  performance markers and the Xtream benchmark inventories keyed on those
  names cover both forms, and the worker reports the same
  `sqlite.content.read` phase with the same row count. The main process
  forwards the flag only when it is exactly `true`.
- Callers do not pass the argument themselves: `readXtreamContent` asks for
  text when the bridge sets `xtreamContentTextReadEnabled`, parses it and
  compares the row count with `count`. `DatabaseService.getXtreamContent`,
  the only reader of the list in the app, goes through it and imports it on
  demand (`xtream-content-read-join.ts`), so the helper loads with the first
  list read and stays out of `launch/renderer.initialBytes`. A direct
  `window.electron.dbGetContent(id, type)` still answers with the rows. The
  bridge type (`XtreamContentRead`) keeps the two forms apart: a call
  without the argument is typed as rows, a call with it as text or rows.
- The helper keeps an answer that already is a list of rows, so a handler
  that drops the third argument (some E2E wrap the handler that way) keeps
  working. If the text does not parse, is not a list or has another row
  count, the helper reads the rows as objects.
- The rows hold numbers, strings and `null` only, so the parse gives the same
  objects with the same keys in the same order;
  `database-worker-content-text-read.spec.ts` holds that on real SQLite and
  `xtream-list-text-read.e2e.ts` in the app.
- A debug trace reports `rowsText` by its length only (`summarizeForTrace`).
  The first rows of a list of objects are summarized field by field; the
  head of the text would be cut at an arbitrary place.
- The first page (`DB_GET_CONTENT_HEAD`), the write path
  (`DB_SAVE_CONTENT`), the self-hosted server and the PWA are unchanged.

`dbGetContent` called from the page to rows the page can use, both forms in
alternating rounds of one build (cloud VM, median of ten rounds from two
runs; the VM is four to five times slower than an Apple Silicon Mac; one
source of a 900,000-row library):

| List | Rows as objects | Rows as text | Text size |
| --- | --- | --- | --- |
| 60,000 movies | 1,060 ms | 598 ms | 22.6 MB |
| 20,000 series | 300 ms | 186 ms | 7.3 MB |
| 20,000 live channels | 274 ms | 150 ms | 5.8 MB |

What is left for 60,000 movies is the read itself: about 0.46 s in the
worker for the query and its row objects, 0.045 s to build the text, 0.05 s
to hand it over and 0.045 s to parse it. Transport is no longer where the
time goes; a further gain has to come from the query or from not reading
the whole list at once.

`IPTVNATOR_DISABLE_XTREAM_LIST_TEXT_READ=1` at Electron launch makes the
preload stop offering the text read (`xtreamContentTextReadEnabled` is
`false`) and the rows cross as objects again. Temporary kill switch,
registered in `tools/kill-switches/kill-switches.json`; remove it with the
flag in 0.29.0.

`DB_GET_CONTENT_HEAD` (`getContentHead` in `content-list.ts`) returns the
first rows of a saved movie or series list, at most 200, in the order the
catalog screen shows by default: `catalog_added`, or `added` in milliseconds
for a row from before that column, newest first, then
`coalesce(provider_order, id)`. The optional fourth argument carries the
verified category selection for this source and profile. The query applies
that selection in place of local category visibility before limiting rows.
The three-argument call retains local visibility. Both paths exclude locked
categories and disabled content types. Live channels and imports without
`completed` status return no rows.
The Xtream store shows these rows while `DB_GET_CONTENT` reads the list
([first page before the list](xtream-portal-compatibility.md#store-composition-and-catalog-windowing)).
The query is the list query with a limit: SQLite still sorts the source's
rows of that type, but only the page is turned into objects and crosses the
two process boundaries. For 60,000 movies in a library of 900,000 rows the
list query limited to 60 rows took 31 ms where the whole list takes 310 ms
in the worker and 138 ms per boundary (4-core Linux VM).
`content-list-head.sqlite.spec.ts` compares the page with the first page the
renderer's own sort gives for the same rows, on real SQLite.

`DB_GLOBAL_SEARCH` returns a shared global-search result union rather than an
Xtream-only row shape:

1. `source_type = "xtream"` rows come from the normalized `content` and
   `categories` tables joined with `playlists`. Xtream title matching uses
   `content_title_fts`, an FTS5 trigram index over `content.title`, for search
   terms with at least one 3+ character token. Tokens are quoted before being
   passed to `MATCH`, so FTS reserved words such as `and` are treated as search
   text instead of degrading to the slow fallback path. SQL prefilters keep both
   raw lower-case tokens and accent-normalized tokens, so an accented query such
   as `Café` can still reach rows stored as either `Café` or `Cafe` before the
   worker's accent-insensitive ranking step. Existing databases rebuild this
   index once through the `migration:content-title-fts-trigram:v1` app-state
   marker before legacy content cleanup/normalization migrations run (the
   diacritics rebuild records that marker too, so it is never rebuilt twice;
   see [VOD multi-source](vod-multi-source.md#short-titles-and-unicode)); fresh
   inserts, deletes, and title updates stay synchronized through SQLite triggers.
   On a catalog above 50,000 titles that rebuild runs in this worker after
   startup, in 5,000-row transactions between requests, after main posts the
   `content-title-fts-build` control message
   (`workers/content-title-fts-build.ts`; contract in the
   [database README](../../libs/shared/database/README.md#title-index-rebuild)).
2. `source_type = "m3u"` rows come from M3U playlist payloads stored in
   `playlists.payload`. The worker uses SQL `payload LIKE` against channel
   `name`/`title` JSON fields only as a coarse candidate prefilter, then parses
   candidate JSON payloads and matches channel name, TVG name, and group title
   case-insensitively in the worker. M3U payload prefilters also preserve raw
   accented token variants next to normalized variants. The SQL candidate query
   is capped by the same stable 5000-row candidate limit used for Xtream search,
   so large
   matching M3U payloads are not loaded without an upper bound.
3. The optional `sources` argument can restrict search to `xtream` or `m3u`,
   but omitted callers keep the backward-compatible behavior of searching all
   supported global-search sources.
4. The optional pagination argument accepts `{ limit, offset }`. The worker
   keeps the legacy default of 50 results when the argument is omitted, but the
   routed global-search view requests one extra row per page to implement
   lazy loading without requiring a separate count query. Candidate selection
   uses a stable max-size pool for every page so score-based in-memory ranking
   cannot shift already-rendered items into later pages.
   The Xtream pool is the 5,000 best matches by FTS rank, ordered by `rank`
   alone (`content-search-order.ts`). FTS5 serves that order itself, so the
   worker joins and filters only the rows the pool needs; with a second order
   term SQLite joined and sorted every match. A three-letter fragment that
   matches 88,000 of 900,000 titles took 324 ms through `globalSearch` on a
   4-core Linux VM and takes 167 ms now, and a search with fewer matches than
   the pool returns the same rows as before. Above the pool size, rows that
   tie on rank at the cut are no longer picked by title.
   `content-search-order.sqlite.spec.ts` holds the query plan and the result
   order on real SQLite. Restart Electron with
   `IPTVNATOR_DISABLE_FTS_RANKED_SEARCH_POOL=1` for the previous order;
   remove the switch after 0.28.
5. Candidate rows are ranked in the worker after the coarse SQL prefilter.
   Exact and prefix matches sort ahead of word-prefix and substring matches;
   short first tokens such as `tv` stay anchored to the start of the title, so
   `TV Sport` matches but `Test TV` does not. These short first-token queries
   bypass trigram FTS and use the `idx_content_title` prefix index path because
   trigram tokenization cannot match 1-2 character terms. Punctuation-joined
   words such as `A&E` or `X-Men` are an exception: tokenization splits them
   into short fragments, so the intact word is preserved as a "compound word"
   (`content-search.util.ts`) that additionally matches as an exact substring —
   a supplemental trigram FTS `MATCH '"a&e"'` query for the Xtream arm (merged
   and deduped with the prefix-index candidates), intact-word `LIKE` contains
   patterns for the per-playlist and M3U payload prefilters, and a
   space-bounded whole-phrase check in the ranking step. All compound arms
   keep the remaining words of the query as SQL constraints — the FTS
   supplement AND-s the non-compound tokens as `LIKE` conditions and the
   `LIKE` prefilters compose per word — so `A&E HD` cannot fill the bounded
   candidate window with titles that only contain `A&E`. This lets `A&E`
   find `US: A&E` anywhere in the title while single short tokens stay
   prefix-anchored (issue #1161).
6. `excludeHidden` still filters hidden Xtream categories and also filters M3U
   channels whose `group.title` is listed in the playlist payload's
   `hiddenGroupTitles`.
7. M3U radio entries are returned as live results with `radio = "true"` and the
   serialized `Channel` attached for renderer playback routing. M3U global
   search rows are not Xtream content rows: they use `xtream_id = -1`, and
   Xtream-only metadata such as `rating`, `added`, and a missing `poster_url`
   is represented as `null`.
8. EPG-program text is not part of this contract; EPG search remains a separate
   feature because it uses different persistence and freshness rules.

### Playlist metadata

1. `DB_CREATE_PLAYLIST`
2. `DB_UPSERT_APP_PLAYLIST`
3. `DB_UPSERT_APP_PLAYLISTS`
4. `DB_GET_APP_PLAYLISTS`
5. `DB_GET_APP_PLAYLIST_METAS`
6. `DB_GET_APP_PLAYLIST`
7. `DB_GET_APP_PLAYLIST_FAVORITE_CHANNELS`
8. `DB_GET_PLAYLIST`
9. `DB_UPDATE_PLAYLIST`
10. `DB_DELETE_PLAYLIST`
11. `DB_DELETE_ALL_PLAYLISTS`
12. `DB_GET_APP_STATE`
13. `DB_SET_APP_STATE`

`DB_UPSERT_APP_PLAYLIST(S)` write whole documents: the row built by the shared
codec (`buildPlaylistRow` in `libs/shared/database`) replaces the stored one.
`playlistConflictUpdate` sets every optional column the document leaves empty
(an empty string or a missing key) to NULL instead of skipping it, because
`parseAppPlaylist` prefers a column over the payload and would otherwise bring
a cleared User-Agent, Referrer, Origin, credential, EPG list or file path back.
Only `date_created` is kept from the first insert. Callers must send the full
document (`PlaylistsService` reads, patches and writes the whole row); a
column-only change goes through `DB_UPDATE_PLAYLIST`. The self-hosted web
backend's playlist repository uses the same conflict update.

`DB_UPSERT_APP_PLAYLIST` also takes the document as text from the renderer:
`{ _id, document, channels }` in place of the playlist object. An object of
100,000 channels is copied three times on its way from the page to the
worker and a string is not, so this is how the window saves a playlist. The
worker parses the text and runs the same write; a text that is not that
playlist is answered with `{ success: false, textRejected: true }` and
nothing is written. Contract, fallbacks and numbers are in the
[M3U contract](m3u-playlist-module.md#m3u-document-save-as-text-electron).

`DB_GET_APP_PLAYLIST_METAS` is the preferred path for summary surfaces such as
the workspace sidebar and dashboard source rail. It selects playlist metadata
columns only and deliberately skips the large `payload` column, which can
contain full parsed M3U channel lists. Full playlist reads must continue using
`DB_GET_APP_PLAYLIST` for one playlist or `DB_GET_APP_PLAYLISTS` for legacy
full-data workflows.

`DB_GET_APP_PLAYLIST` takes an optional `{ split: true }` from the renderer
and then answers `{ playlist, document }`: the playlist without its channels
and the stored document as text, which the page parses itself. An object of
100,000 channels is copied three times on its way to the page and a string
is not, so this is how the window reads an M3U playlist; contract, fallbacks
and numbers are in the
[M3U contract](m3u-playlist-module.md#m3u-document-read-in-two-parts-electron).
The main process forwards the flag only when it is exactly `true`.

`DB_GET_APP_PLAYLIST_FAVORITE_CHANNELS` is a dashboard-oriented M3U fast path.
It resolves a playlist's favorite IDs to matching channel payloads inside the
DB worker and returns only the matched channels plus favorite order metadata.
Renderer code must still fall back to `DB_GET_APP_PLAYLIST` when the fast path
is unavailable or the SQLite playlist migration has not completed.
It answers with the first entry of a URL listed twice; the Favorites page
shows the last one, so it does not use this operation.

`DB_GET_M3U_FAVORITES_DOCUMENT(playlistId)` returns `{ favorites, updateDate,
playlist: { items } }` with only the channels whose id or URL is a favorite,
every entry of a repeated URL included, or `null` when the playlist is missing
or has no channel list. The Favorites page resolves it like a whole playlist:
[M3U favorites without the other channels](m3u-playlist-module.md#m3u-favorites-without-the-other-channels-electron).

`DB_TOUCH_M3U_HISTORY(playlistId, item)` is the same kind of write for the
watch history: it moves the watched channel to the front of
`playlists.recently_viewed` in one synchronous worker transaction and answers
with `_id` and `recentlyViewed`. Neither operation selects the document.
M3U documents are stored in `playlist_payloads`, not in the `playlists` row
(see "M3U document storage (Electron)" in the M3U contract). Operations that
need a document select it through `selectPlaylistRows` /
`storedPlaylistPayload`; operations that change one go through
`writePlaylistRow`. A write to another `playlists` column of an M3U row no
longer rewrites the document.

`DB_GET_M3U_DOCUMENT_META(playlistId)` and `DB_SAVE_M3U_DOCUMENT_META(playlist)`
read and save an M3U playlist's document without `playlist.items`, so a
settings, favorites or history change neither sends the channels across
IPC nor writes them again. The saved fields live in `playlist_document_meta`
and supersede the stored document's fields on every read; both operations
return `null` for a playlist they do not cover. Contract and measurements:
[M3U document fields without the channels](m3u-playlist-module.md#m3u-document-fields-without-the-channels-electron).

`DB_MUTATE_M3U_FAVORITES(playlistId, mutation)` is the compact standalone
M3U write path. Explicit add/remove URL + optional legacy channel ID, or a
requested order, is applied to the latest `playlists.favorites` in one
synchronous worker transaction using `.run()`. Missing/non-M3U sources and
invalid requests reject; a failed write rolls back and never reports success.
The response contains only `_id` and `favorites`. No catalog is selected,
parsed, serialized or returned by this operation. Existing readers prefer the
favorites column over stale copies in the payload. Physical storage remains
unchanged: a growing/shrinking favorites value can still rewrite the large
SQLite record and generate substantial WAL.

### Xtream refresh helpers

1. `DB_DELETE_XTREAM_CONTENT`
2. `DB_RESTORE_XTREAM_USER_DATA`

`DB_DELETE_XTREAM_CONTENT` takes an optional fifth argument `retainRows`.
With it the worker invalidates the listed types and returns the same user
state, but keeps the rows and arms a merge for each type; the next
`DB_SAVE_CATEGORIES` and `DB_SAVE_CONTENT` of that type then write only what
differs from the saved rows. The calls, their order and their phases are the
same as for a replacement. See
[Xtream compatibility](./xtream-portal-compatibility.md#runtime-selection-and-ownership).

### Favorites

1. `DB_ADD_FAVORITE`
2. `DB_REMOVE_FAVORITE`
3. `DB_IS_FAVORITE`
4. `DB_GET_FAVORITES`
5. `DB_GET_GLOBAL_FAVORITES`
6. `DB_GET_ALL_GLOBAL_FAVORITES`
7. `DB_REORDER_GLOBAL_FAVORITES`
8. `DB_RESTORE_XTREAM_FAVORITES`
9. `DB_GET_FAVORITES_FOR_BACKUP`

Xtream favorites persist known provider-ID conflicts in `identity_conflict`; a later
sparse refresh cannot clear them. Full saved TMDB/year confirmation may clear the flag,
while absence alone does not set it. The flag is migrated on existing durable tables
and included as identity-conflict evidence in backup snapshots.
Xtream favorites survive catalog/category deletion through nullable `content_id`
links and independent typed provider identities plus display snapshots. Reads
return the durable `favorite_id`, nullable catalog IDs and `catalog_status`;
remove accepts `{ favoriteId }` and reorder accepts `favorite_id` without a
catalog row. Legacy content-ID callers resolve playlist/type/provider identity,
including duplicate category rows. `DB_GET_CONTENT_BY_XTREAM_ID` accepts optional
normalized TMDB/year evidence from the displayed detail or played item. It excludes
known conflicting duplicates, ranks full confirmation first, and preserves legacy
lookup behavior when evidence is omitted. Favorite status/actions use the selected
internal row ID consistently. Import completion reconciles links and saved
metadata; detail enrichment also updates the snapshot. Known identity conflicts
remain unresolved. See [Xtream compatibility](./xtream-portal-compatibility.md#durable-electron-favorites).

The lookup returns the catalog row's `tmdb_id` and `release_year` with its
title and poster. Synchronized Xtream history uses those returned fields to
confirm the match before showing the catalog title and artwork.

The lookup also accepts an optional local `categoryId` restriction, independent
of TMDB/year evidence. Cold detail Back uses it to verify route membership before
recovering another category; duplicate typed provider IDs retain their original
category context. Omitting the selector preserves existing lookup behavior.
The optional `excludeLocked` flag is forwarded through the same IPC chain for
shared-favorite projection. It applies the worker's category-lock condition before
choosing a duplicate. Omitted flags preserve raw lookups used by the PIN guard.
The renderer also rejects unreadable or changed lock state around these reads.

`DB_RESTORE_XTREAM_FAVORITES` materializes pending/backup snapshots without an
online catalog. Inserts and their replay receipt share one synchronous worker
transaction, so retry after removal does not resurrect an item. Explicit backup
imports supply a fresh restore ID; legacy pending payloads use a canonical
hash. `DB_DELETE_XTREAM_CONTENT` returns no canonical favorites to replay.
`DB_GET_FAVORITES_FOR_BACKUP` deliberately includes locked/unresolved rows;
ordinary UI reads preserve parental-lock filtering. A failed export read must
propagate to the caller.

### Recently viewed

1. `DB_GET_RECENTLY_VIEWED`
2. `DB_CLEAR_RECENTLY_VIEWED`
3. `DB_GET_RECENT_ITEMS`
4. `DB_ADD_RECENT_ITEM`
5. `DB_CLEAR_PLAYLIST_RECENT_ITEMS`
6. `DB_REMOVE_RECENT_ITEM`

### Playback positions

1. `DB_SAVE_PLAYBACK_POSITION`
2. `DB_GET_PLAYBACK_POSITION`
3. `DB_GET_SERIES_PLAYBACK_POSITIONS`
4. `DB_GET_RECENT_PLAYBACK_POSITIONS`
5. `DB_GET_ALL_PLAYBACK_POSITIONS`
6. `DB_CLEAR_PLAYBACK_POSITION`
7. `DB_REPLACE_ALL_PLAYBACK_POSITIONS`

Backup restore uses `DB_REPLACE_ALL_PLAYBACK_POSITIONS` to replace only the
specified playlist's positions in one synchronous transaction. Every insert
and the delete use `.run()` so an insertion failure rolls the whole replacement
back. An empty replacement deliberately clears that playlist. Renderer backup
callers propagate read/write errors and retain pending restore state for retry;
normal playback persistence keeps its best-effort behavior. The renderer checks
atomic replacement support at the start of the immediate or deferred restore
pass, before updating existing categories, collections, positions, or pins.
Missing support fails restore with the pending snapshot retained; it does not
switch ordinary Xtream storage or backup export away from SQLite. Deferred
catalog import can still seed newly imported categories from pending visibility
state before that restore pass runs.

### Storage usage and compaction

1. `DB_GET_STORAGE_USAGE`
2. `DB_COMPACT_DATABASE`

Both are main-dispatched: the renderer calls `STORAGE_GET_USAGE` and
`STORAGE_COMPACT_DATABASE`, and `events/storage.events.ts` forwards them to the
worker. Measurement reads `dbstat` in aggregate mode and never writes.
Compaction runs `VACUUM` and a truncating WAL checkpoint on the writer
connection, so it queues behind other worker operations like any write. See
[Storage usage](storage-usage.md).

## SQLite Concurrency Rules

EPG remains on its own worker, so both workers must use compatible SQLite
pragmas.

Applied now in both the shared connection path and worker-owned connections:

1. `foreign_keys = ON`. The private connections that clear all guide rows
   during handoff or a full reset disable checks and delete child tables
   first so SQLite can truncate each table in bulk.
2. `journal_mode = WAL` on published files. A new guide file uses the
   rollback journal during its initial copy.
3. `busy_timeout = 5000`, except the writable database worker, which waits
   60 s (`database-worker-busy-timeout.ts`). The longer timeout still covers
   legacy single-file operation. The normal XMLTV writer uses a separate
   [guide file](../../libs/shared/database/README.md#desktop-xmltv-cache).
   Only the initial reservation and handoff write to the catalogue. Publication
   uses IMMEDIATE on the guide alone. A guide lookup retries once if the
   active connection changes during the read. Worker admission serializes
   clears with the initial handoff, then releases the slot before downloads.
   The optional small-guide search index is retried on the active file.
   The M3U favorites and watch history mutations use BEGIN IMMEDIATE before
   reading. This lets SQLite wait for a concurrent handoff before taking a
   snapshot that would otherwise be stale at the first UPDATE.
   `IPTVNATOR_DISABLE_DB_WORKER_LONG_BUSY_TIMEOUT=1` restores 5 s; remove the
   switch after 0.27.

The XMLTV writer uses an 8 MiB SQLite page cache and disables memory mapping
on its own connection. During publication of at least 100,000 staged programmes
in the dedicated guide, the default writer budget rises to 32 MiB. Commit
and rollback both restore 8 MiB. Temporary tables keep their separate 2 MiB
budget. Other connections keep their independent read budgets.
`IPTVNATOR_DISABLE_EPG_WAL_TUNING=1` skips the writer's optional WAL tuning.

For diagnostics, `IPTVNATOR_DISABLE_EPG_FAST_IMPORT=1` restores the former
worker young generation and writer cache settings, uses SAX for all XML,
stages one row per statement and uses SQL windows for interval merging.
It also restores programme writes in batches of 1,000, full channel
enumeration and plain rowid order for the search boundary lookup.
It disables compact date acceleration, timestamp
memoization, HTTP revalidation and incremental publication. It keeps
unmigrated profiles on the legacy file.
A started or completed move always uses the dedicated cache to avoid
divergent data. Remove the switch after 0.27.

Current sources:

1. `libs/shared/database/src/lib/connection.ts`
2. `apps/electron-backend/src/app/workers/database.worker-connection.ts`
3. `apps/electron-backend/src/app/workers/epg-parser.worker.ts`

Main-process EPG ownership is split across focused event modules:

1. `apps/electron-backend/src/app/events/epg.events.ts` registers EPG IPC
   handlers and delegates to the modules below.
2. `apps/electron-backend/src/app/events/epg-fetch.service.ts` owns EPG
   freshness checks and multi-URL fetch orchestration.
3. `apps/electron-backend/src/app/events/epg-mapping.service.ts` owns manual
   EPG channel-mapping resolution and CRUD at the IPC boundary.
4. `apps/electron-backend/src/app/events/epg-worker.service.ts` owns EPG
   worker creation, renderer progress updates, fetch worker lifecycle, and
   clear-worker lifecycle.
5. `apps/electron-backend/src/app/events/epg-query.service.ts` supplies the
   active connection, desktop mapping lookup, clock and redacting logger to
   `EpgQueries`. Keep playlist and Xtream catalogue joins in this adapter.
6. `@iptvnator/shared/epg-store/queries` owns schedule, current programme,
   metadata, guide window, coverage, search and source freshness queries.
   A dedicated guide can be queried without a catalogue. The host resolves
   batch and window mappings before each call. Electron still applies access
   checks and retries failed read-worker requests on the main connection.

Keep worker lifecycle state out of IPC registration. Extend reusable reads
under `libs/shared/epg-store/src/queries`. Keep worker progress and lifecycle
changes in `epg-worker.service.ts`.

EPG fetch workers use an inactivity watchdog. `EpgWorkerService` starts it
when the worker is created. Fetch and clear workers pause their deadlines
while waiting for database admission. The runtime rechecks outstanding
shutdowns after each wait. Sending the command starts a fresh deadline.
The fetch handler refreshes it on migration checkpoints, even after a
failed cancellation, and whenever an
`EPG_PROGRESS` event increases the channel or program counters. This lets very
large XMLTV imports continue for longer than the nominal timeout as long as the
parser/database pipeline is still making progress, while still terminating a
worker that stops emitting progress.

## UI Behavior Changes

### Search

Electron resolves [linked category selections](category-selection.md) for
the requested sources and sections before sending search to the worker.
Apply the effective predicate before candidate limits on every search path.
For Xtream the exact provider ID must agree on category and content rows.
Do not infer it from numeric keys on upgrade. Until refresh, rows without
that evidence are omitted from selected results. Other sources remain
searchable. M3U compares the original group key in both indexed and fallback
reads. Independent locks and channel visibility still apply.

One- and two-character Xtream title prefixes are shorter than a trigram.
For Latin letters with common accents, generate disjoint GLOB variants
including composed and decomposed forms. Each arm uses `idx_content_title`.
Apply visibility rules and any remaining tokens once to the combined candidates
before ordering and pagination. Other scripts keep the existing prefix path.
This read uses the existing schema and worker messages.

Xtream search now guards against stale async responses:

1. local playlist search uses a monotonically increasing request version
2. global search uses a separate request version in the routed workspace search
   component
3. clearing search invalidates older pending results

This prevents an older worker response from repainting over a newer query or a
cleared search state.

Global M3U search reads a channel index (`m3u_search_fts`) that the worker
builds in the background from the stored documents, and falls back to the
document of any playlist whose index is not ready: a raw JSON prefilter
(SQLite LIKE) selects those documents, the worker parses them and scores
the channel name, `tvg.name` and group title. Either way it keeps the first
5,000 scored channels in playlist name, ID and channel order, in one SQL
statement per search. Contract, measurements and the
`IPTVNATOR_DISABLE_M3U_SEARCH_INDEX=1` switch:
[M3U channel search index](m3u-playlist-module.md#m3u-channel-search-index-electron).

Restart Electron with `IPTVNATOR_DISABLE_M3U_BROAD_PREFILTER=1` to use the
field-wrapped SQL patterns in the document prefilter. Remove this
switch within two releases of its introduction.

### Xtream type-aware content lookup

Xtream UI flows must treat `xtream_id` as only partially unique.

Current contract:

1. `xtream_id` can collide across `live`, `movie`, and `series` within the same
   playlist.
2. Any DB-backed lookup that starts from an Xtream result card, favorite button,
   recent-item update, continue-watching flow, or detail route must resolve
   content by:
    - `playlist_id`
    - `xtream_id`
    - `content.type`
3. Mixed Xtream collection identity must key entries by `type + xtream_id`,
   not `xtream_id` alone. This includes favorites maps, recent-item lists,
   dashboard collection payloads, and other UI state keyed off persisted
   Xtream content.

Why this matters:

- Search results are already type-filtered, so resolving favorites by only
  `playlist_id + xtream_id` can favorite the wrong persisted row when IDs
  collide.
- Continue-watching / recently-viewed flows that resolve by only
  `playlist_id + xtream_id` can store the wrong persisted row when a series or
  movie ID collides with a live entry.
- Mixed favorites maps keyed only by `xtream_id` can mark an unrelated live row
  as favorited when the actual favorite is a movie or series with the same
  numeric ID.
- Mixed recent/favorites collection items keyed only by `xtream_id` can cause
  local UI state to remove, reorder, or reactivate the wrong Xtream entry when
  different content types collide.

Current implementation paths:

1. `apps/electron-backend/src/app/database/operations/content.operations.ts`
2. `libs/portal/xtream/data-access/src/lib/with-favorites.feature.ts`
3. `libs/portal/xtream/data-access/src/lib/with-recent-items.ts`
4. `libs/portal/xtream/feature/src/lib/portal-channels-list/portal-channels-list.component.ts`
5. `libs/portal/shared/data-access/src/lib/collection/unified-recent-data.service.ts`
6. `libs/portal/shared/data-access/src/lib/collection/unified-favorites-data.service.ts`

### Busy states

The UI now has explicit long-running state for destructive operations:

1. recent playlist rows show row-level refresh/delete spinners
2. Xtream import overlay shows phase text and a cancel action
3. Xtream playlist rows show request-scoped progress and cancel actions
4. busy rows block repeat clicks while an operation is in flight
5. settings "remove all playlists" owns its own spinner/disabled state and
   consumes request-scoped DB operation events for progress text while the
   worker deletes playlist data

These changes matter because once SQLite work leaves the main thread, the
renderer can actually paint the loading state instead of freezing.

## Build And Packaging Notes

### Worker bundling

`apps/electron-backend/build-worker.js` produces three bundles:

1. `apps/electron-backend/src/app/workers/epg-parser.worker.ts` →
   `dist/apps/electron-backend/workers/epg-parser.worker.js`
2. `apps/electron-backend/src/app/workers/database.worker.ts` →
   `dist/apps/electron-backend/workers/database.worker.js`
3. `apps/electron-backend/src/app/workers/playlist-refresh.worker.ts` →
   `dist/apps/electron-backend/workers/playlist-refresh.worker.js`

It also writes `workers/sports-team-dictionary.js`, the Sports team
dictionary (`sports/team-dictionary.data.ts`, 3.7 MB of source). An esbuild
plugin (`build-worker.sports-dictionary.js`) keeps that module out of the
worker bundles and points its `require` at the sibling file, which
`sports/match.ts` loads on the first sports guide request. Inside
`database.worker.js` (6.5 MB with it, 0.5 MB without) every start of the
writable worker and of the two EPG read workers read it and kept it in
memory: the main process held 24 MB more on a small profile and 41 MB more
on the large-library profile (Linux, resident set seven seconds after
launch). It changes no launch time once the worker is prewarmed.
`extraResources` packages the whole `workers` directory, so the file ships
next to the worker without a packaging rule, and
`sports-team-dictionary-bundle.spec.ts` builds the worker with the same
plugin and starts it without the file.

The worker build also aliases:

1. `@iptvnator/shared/database/schema`
2. `@iptvnator/shared/database/path-utils`

These aliases avoid importing the shared database barrel from inside the worker,
which would otherwise pull in runtime code that assumes the main Electron
process environment.

### Worker path resolution

`DatabaseWorkerClient` resolves:

1. development path from `__dirname`
2. packaged path from `process.resourcesPath/dist/apps/electron-backend/workers/...`
3. fallback packaged path from `path.dirname(app.getAppPath())`

### Packaged artifact verification

`tools/packaging/verify-electron-package-layout.mjs` verifies packaged worker
artifacts for:

1. Linux unpacked resources
2. macOS app bundles
3. Windows unpacked app resources

The verifier's `workerFiles` list currently checks:

1. `epg-parser.worker.js`
2. `database.worker.js`
3. `sports-team-dictionary.js`, which the database worker requires at run time

The playlist refresh bundle is produced by the worker build, but is not yet a
third explicit `workerFiles` check. The verifier also checks:

1. `better-sqlite3` in one approved unpacked node_modules location
2. Snap packaging compatibility settings for `better-sqlite3`:
    - `snap.base = core22`
    - Snap launch args keep the X11 fallback
    - Snap and the other non-Flatpak Linux artifacts build on Ubuntu 22.04, while Flatpak builds on a separate Ubuntu 24.04 CI runner

### Development rebuild rule

Worker-backed database logic is executed from the compiled bundle at:

1. `dist/apps/electron-backend/workers/database.worker.js`

Do not assume a source edit is active in the live app. If a fix touches:

1. `apps/electron-backend/src/app/database/operations/`
2. `apps/electron-backend/src/app/workers/`
3. `apps/electron-backend/src/app/events/database/`
4. preload-backed DB methods consumed by the renderer

then the safe workflow is:

1. rebuild the worker bundle, or the full `electron-backend` target if preload,
   main-process, or web output also changed
2. confirm the new `dist/` artifact exists or has a fresh timestamp
3. restart the Electron process
4. only then rerun CDP/manual checks or Electron E2E

A running Electron app keeps using the worker bundle it already loaded at
startup. This is a common reason a worker fix appears "not working" in manual
verification even when the source patch is correct.

## Gotchas

### Prepared-statement writes inside a transaction must use `.run()`, not `.execute()`

Drizzle's `PreparedQuery.execute()` on the `better-sqlite3` driver returns a
**promise** and defers the actual SQL to a microtask. Our bulk writers run their
statements inside a **synchronous** `db.transaction(() => { ... })` callback,
which cannot `await`. If the statement is dispatched with `.execute()`, the
transaction commits before the deferred promise settles, so the write is a
**silent no-op** — no error, no rows changed.

Always call the synchronous `.run(placeholderValues)` on prepared statements
executed inside a synchronous transaction callback:

```ts
// favorites is playlist-scoped: filter by (contentId, playlistId), otherwise
// a same-contentId favorite in another playlist gets rewritten too.
const stmt = db
    .update(schema.favorites)
    .set({ position: sql<number>`${sql.placeholder('position')}` })
    .where(
        and(
            eq(schema.favorites.contentId, sql.placeholder('contentId')),
            eq(schema.favorites.playlistId, sql.placeholder('playlistId'))
        )
    )
    .prepare();

db.transaction(() => {
    for (const { content_id, playlist_id, position } of chunk) {
        // NOT .execute()
        stmt.run({ position, contentId: content_id, playlistId: playlist_id });
    }
});
```

This bit `reorderGlobalFavorites` and `removeRecentItemsBatch` (issue #1137):
custom favorites drag-and-drop order silently never persisted for the
per-playlist ("this playlist") view. Global ("all playlists") favorites masked
it because that path also persists an order to the `appState`
`global-favorites-channel-order-v1` key and re-applies it on read, independent
of the DB `position` column. The mocked operations specs did not catch it —
a jest mock records an `.execute()` call the same as a `.run()` call, so the
regression tests explicitly assert `.run()` is used and `.execute()` is not.

## Testing

### Unit coverage added

`libs/services/src/lib/database-electron.operations.spec.ts` covers concurrent
renderer operation isolation, cancellation acknowledgement versus completion,
modern/legacy progress listener cleanup on success and failure, failed-delete
results, restore payload preservation, and cancellation capability guards.

`apps/electron-backend/src/app/workers/database-worker-operation-lifecycle.spec.ts`
covers request/operation correlation across concurrent imports, cancellation of
one operation without cancelling another, progress flush before error events,
error serialization and subsequent requests, and non-cancellable delete-all.
These protocol tests mock SQL operations; historical migration, durable
favorites and packaged-worker tests remain the real SQLite persistence checks.

`apps/electron-backend/src/app/services/database-worker-client.spec.ts`
covers:

1. worker ready -> request -> response flow
2. event forwarding to a pending request
3. serialized worker error propagation
4. `AbortError` propagation for cancelled work
5. cancel message routing to the live worker
6. worker exit recovery and fresh worker startup
7. stale message/error/exit events cannot change a replacement worker's state;
   shutdown rejects requests still waiting for readiness
8. `drainAndShutdown()` waits for accepted requests (including one sent during
   the drain) before `close` and terminate, gives up on a stuck request or a
   worker that never exits, and starts no new worker afterwards

`apps/electron-backend/src/app/events/epg.events.spec.ts` covers:

1. shared worker bootstrap usage for the EPG worker
2. `nativeModuleSearchPaths` forwarding into workerData
3. actionable worker-path resolution failures
4. EPG clear worker rejection on unexpected exit or timeout
5. case-insensitive EPG program lookup fallbacks
6. metadata lookup precedence for exact/case-insensitive id and display name
7. malformed EPG row filtering
8. active EPG fetches keep running when worker progress keeps moving

`apps/electron-backend/src/app/workers/worker-runtime-paths.spec.ts` covers:

1. packaged and development worker path resolution
2. packaged native-module search path ordering
3. aggregated native module resolution errors

### Electron responsiveness coverage

`apps/electron-backend-e2e/src/xtream-responsiveness.e2e.ts` covers:

1. large Xtream import shows the overlay promptly
2. DB worker progress events advance during import
3. renderer animation frames continue while import/delete are in progress
4. large Xtream playlist delete shows row-level busy UI and completes cleanly

`apps/electron-backend-e2e/src/electron-test-fixtures.ts` now also captures:

1. `DB_OPERATION_EVENT` history in the renderer
2. a requestAnimationFrame counter for repaint assertions

For deterministic E2E timing, tests may set:

```bash
IPTVNATOR_DB_WORKER_BATCH_DELAY_MS=20
```

This artificial delay is test-only and disabled by default. At the default
value of `0`, every cancellable batch checkpoint still yields one event-loop
turn without adding a timer delay. That yield lets the worker receive a queued
cancel message before starting the next batch.

Its companion, also test-only, shrinks the catalog write budget so a
few-thousand-row mock catalog still produces several commits — and therefore
several checkpoints and progress events — to observe mid-import:

```bash
IPTVNATOR_DB_WORKER_ROWS_PER_TRANSACTION=100
```

Unset, or set to anything but a positive integer, it leaves the default
`CONTENT_ROWS_PER_TRANSACTION` of 10,000 in place (see "Catalog write
batching"). Neither knob belongs in a production launch.

### Useful verification commands

```bash
pnpm exec jest --config apps/electron-backend/jest.config.ts --runInBand apps/electron-backend/src/app/services/database-worker-client.spec.ts apps/electron-backend/src/app/events/epg.events.spec.ts apps/electron-backend/src/app/workers/worker-runtime-paths.spec.ts
pnpm nx run electron-backend:build-worker
pnpm exec tsc -p apps/electron-backend/tsconfig.app.json --noEmit
pnpm exec tsc -p apps/web/tsconfig.app.json --noEmit
pnpm nx run electron-backend-e2e:e2e -- --project=electron --grep "Electron Xtream Responsiveness"
pnpm run verify:package-layout -- macos arm64
pnpm run verify:package-layout -- linux
pnpm run verify:package-layout -- windows
```

### Electron runtime validation

```bash
pnpm nx serve electron-backend
agent-browser --cdp 9222 tab list
agent-browser --cdp 9222 tab 1
agent-browser --cdp 9222 snapshot -i -c -d 3
pnpm run smoke:packaged -- macos arm64
```

When worker-backed behavior changed, rebuild and restart before reconnecting:

```bash
pnpm nx run electron-backend:build-worker
CI=1 NX_TASKS_RUNNER_DYNAMIC_OUTPUT=false pnpm nx run electron-backend:build --skip-nx-cache
stat -f "%Sm %N" dist/apps/electron-backend/workers/database.worker.js
```

Then restart the Electron process and reconnect to `127.0.0.1:9222`.

### Electron freeze tracing

When a renderer route freezes before DevTools become usable, start Electron with
one of these opt-in trace flags and inspect the terminal output:

```bash
IPTVNATOR_TRACE_STARTUP=1 pnpm run serve:backend
```

Available trace flags:

1. `IPTVNATOR_TRACE_STARTUP=1`
   Enables the broad startup trace set: BrowserWindow lifecycle, renderer
   bridge calls, DB worker requests/events, and SQL tracing.
2. `IPTVNATOR_TRACE_IPC=1`
   Logs `window.electron.*` method calls crossing the preload bridge so you can
   see whether the renderer is still reaching Electron main.
3. `IPTVNATOR_TRACE_DB=1`
   Logs redacted `DatabaseWorkerClient` request dispatch, completion timing,
   and emitted `DB_OPERATION_EVENT` summaries. It also enables the safe SQL
   statement-type summaries described below.
4. `IPTVNATOR_TRACE_SQL=1`
   Logs only a fixed allowlisted statement type such as `SELECT`, `INSERT`, or
   `UPDATE` for the shared main-process and worker connections. The verbose
   hook output passes through
   `libs/shared/logging/src/lib/sql-trace-summary.ts`; expanded SQL text and
   bound values are never emitted.
5. `IPTVNATOR_TRACE_WINDOW=1`
   Logs BrowserWindow loading, navigation, `unresponsive`, and
   `render-process-gone` transitions.
6. `IPTVNATOR_TRACE_RENDERER_CONSOLE=1`
   Mirrors renderer console messages into the Electron terminal output when the
   renderer itself is the thing getting wedged.

### Electron E2E troubleshooting

If a production-mode Electron or Electron E2E launch shows `ERR_FILE_NOT_FOUND`
for hashed `chunk-*.js`, `main-*.js`, or `styles-*.css` assets:

1. treat `dist/apps/web` as stale first
2. rerun a deterministic production build, for example:

```bash
CI=1 NX_TASKS_RUNNER_DYNAMIC_OUTPUT=false pnpm nx run electron-backend:build --skip-nx-cache
```

3. verify `dist/apps/web/index.html` uses `<base href="./">` before relaunching
   Electron in file-backed mode

## Current Limitations

These remain intentionally out of scope:

1. moving network-heavy Xtream fetches off the current path
2. migrating explicitly lightweight download and EPG-specific main-process
   handlers without evidence that they block Electron main
3. richer delete progress reporting for bulk destructive operations
4. repo-wide Angular/Jest cleanup for the currently failing web test baseline

## Extending The Worker

When adding another heavy SQLite operation:

1. Put SQL-heavy logic in `apps/electron-backend/src/app/database/operations/`.
2. Add the channel name to `database-worker.types.ts`.
3. Add one handler entry to the matching domain table:
   `database-worker-catalog-operations.ts` (local sync, categories, content,
   EPG reads, search), `database-worker-playlist-operations.ts` (playlists,
   app state, tracked delete/restore) or
   `database-worker-library-operations.ts` (TMDB, titles, VOD pins,
   favorites, recent items, playback positions).
   `database-worker-operations.ts` merges them and `executeRequest` only looks
   the operation up (own keys only), so there is no switch to extend.
   `database-worker-operations.spec.ts` runs every entry. Whole-file storage
   work goes to `STORAGE_OPERATIONS`, M3U document work to
   `database-worker-m3u-document.ts`.
4. Proxy the IPC handler through `DatabaseWorkerClient`.
5. If the renderer needs progress, emit a request-scoped `DbOperationEvent`.
6. Reuse existing preload/service APIs where possible instead of creating a new
   renderer-facing contract.
7. Re-run the worker unit test and at least one Electron runtime smoke.

### Optional favorites projection

`DB_FAVORITES_LOCAL` follows the fixed local CAS protocol used by activity, with
independent favorite record types and tables. The main handler verifies the
selected source-server instance before dispatch; only the worker opens SQLite.
Projection and pending membership operations commit in one synchronous SQLite
transaction. Renderer retries preserve sibling-window changes and recheck the
captured consent/source ownership. No callback, SQL or media address crosses this
bridge. The worker bundler explicitly maps the favorites secondary entries before
the parent interface/database aliases.
