# Database

Shared database library for IPTVnator providing Drizzle ORM schema and connection utilities.

## Usage

```typescript
// Connection
import { getDatabase, initDatabase } from '@iptvnator/shared/database';

// Schema and types
import {
    content,
    categories,
    playlists,
    type Content,
} from '@iptvnator/shared/database';
```

## Exports

### Schema (`schema.ts`)

- **Tables**: `playlists`, `categories`, `content`, `recentlyViewed`, `favorites`
- **Types**: `Playlist`, `Category`, `Content`, `RecentlyViewed`, `Favorite` (and `New*` variants)

### Connection (`connection.ts`)

- `getDatabase(options?)` and `initDatabase(options?)` share one connection.
  The first call opens it for reading and writing by default. Pass
  `{ readonly: true }` on that first call for read-only access. Later calls
  reuse the existing connection and cannot change its access mode.
- A failed initialization does not stick: the attempt closes any handle it
  opened and is forgotten, so every caller of that attempt sees its rejection
  and the next `getDatabase()`/`initDatabase()` call opens the file again.
  `src/lib/connection-retry.spec.ts` covers a failed open and a half-open
  handle on real SQLite; `src/lib/connection-init-failure.spec.ts` forces
  each failure branch in-process. The Electron main process retries a failed startup
  open a few times, then shows an error dialog; it runs its download and
  recording recovery passes only after a startup attempt succeeds, and they
  skip work this process already owns
  (`apps/electron-backend/src/app/startup/database-startup.ts`).
- `closeDatabase()` - Close connection
- `getDatabasePath()` - Get database file path

The EPG search index stores start instants that SQLite can normalize with its
built-in functions. Changes to the index expression must rebuild the versioned
index so previously indexed rows use the new rules.

### Connection observer (`connection-observer.ts`)

- `setDatabaseConnectionObserver(observer | null)` - Called by `initDatabase` with each connection it opens, before any statement runs on it. The Electron main process registers one only with `IPTVNATOR_PERF_CAPTURE=1`, to count main-thread SQL statements. The module has no runtime dependencies and is also importable as `@iptvnator/shared/database/connection-observer`.

## Activity-sync storage

`@iptvnator/shared/database/activity-sync` provides opt-in SQLite stores for
activity state, local pending operations and server idempotency receipts. The
module does not alter `initDatabase()` or migrate/upload legacy playback rows.
Its constructors create only additive activity tables and indexes, and local
projection/outbox changes share one synchronous transaction. Optional delivery
leases live inside those JSON records and are checked during compare-and-swap;
legacy records without leases remain valid. No schema migration is required.
Server state and receipts also commit together, including durable reset barriers. The owning
runtime must verify the selected instance/source incarnation and provide the
connection. Electron read/list/pending/compare-and-swap operations run in the
database worker through the fixed `DB_ACTIVITY_LOCAL` IPC. NAS routes use a
separate server store and persisted source incarnations. See the
[self-hosted activity contract](../../../docs/architecture/pwa-self-hosted.md#viewing-activity-synchronization).

## Favorites-sync storage

`@iptvnator/shared/database/favorites-sync` provides separate additive local
projection/outbox tables and server state/receipt tables. Constructors preserve
all historical favorites, catalogs, playlists, history and activity tables.
Membership changes and local sync intent commit together; server removals retain
a persistent revision. Electron uses the worker-only `DB_FAVORITES_LOCAL` CAS
bridge. The owning runtime verifies instance, consent and source incarnation.
See [the favorites contract](../../../docs/architecture/pwa-self-hosted.md#favorites-synchronization).

## History-sync storage

`@iptvnator/shared/database/history-sync` owns additive source-scoped local/server
history tables and durable operation receipts. It does not migrate, delete or
upload legacy recently-viewed rows. Local projection/outbox updates share a
transaction; native renderer writes use `DB_HISTORY_LOCAL` compare-and-swap.
Server touches, removals and clears persist with their receipt decision.
Server acceptance time uses a persisted per-instance clock in the same transaction
as state and receipts. Its first write seeds from pre-clock source states; normal
writes read only the instance clock, preserving cross-source order on restart or
clock rollback without scanning all histories for every operation.
Historical schema tests preserve populated 0.19–0.24 tables through rollback and reopening.
See [Recently Viewed sync](../../../docs/architecture/pwa-self-hosted.md#recently-viewed-synchronization).

## Database Location

The SQLite database is stored at `<data root>/databases/iptvnator.db`. The data
root is resolved in this order:

1. `IPTVNATOR_E2E_DATA_DIR` (E2E runs only)
2. `IPTVNATOR_DATA_DIR` (an operator-selected data root for deployments
   with a mounted volume, for example `/data`)
3. `~/.iptvnator`

Electron selects a separate database when connected to a source server:
`<data root>/server-profiles/<sha256(instanceId)>/databases/iptvnator.db`.
The main process chooses this profile before opening a database or starting
its worker. Disconnecting returns to the retained standalone database.

## Desktop XMLTV cache

The Electron parser worker moves the four guide tables to `epg-<id>.db`
beside the selected profile's `iptvnator.db`. The main database retains
manual bindings, playlists, history, favorites and settings. Its normal
startup migrations still run first, including the legacy source backfill.
A profile without a published cache continues to read its existing guide.

`epg-cache-migration.ts` reserves a random file ID in `app_state` under
`epg-cache:pending:v1`. A deferred transaction writes only to the new file,
copying the guide rows, programme IDs, channel ownership and alias metadata
before building indexes. The file also owns `epg_http_cache` for HTTP
validators. A fresh file uses its rollback journal with FULL synchronization
during the initial bulk copy to avoid writing the new archive twice. The
version marker commits with the data. The worker verifies WAL mode on the
guide file before switching the key to `epg-cache:v1` and clearing all four
old tables in one catalogue transaction. The original remains authoritative
until commit. Other catalogue writers may briefly wait during this handoff.
The bulk copy uses an 8 MiB page cache to limit index sorting memory.
The private catalogue connection keeps memory mapping off during cleanup
because truncation visits the old archive's pages in a single pass.

An incomplete legacy source backfill keeps the catalogue authoritative
until startup retries it successfully. A failed copy rolls back. A failed
switch can reuse the completed copy on retry. The worker reports progress
while copying programmes in ID order and building indexes. A clear of one
source or the whole guide discards an unpublished file before editing the
catalogue, so cleanup does not require space for a second archive. The first move still needs room for the guide, its indexes,
temporary sorting files and journals alongside the existing catalogue.
Freed catalogue pages are reusable and can be reclaimed through Compact.

Keep both database files together when moving a closed desktop profile.
Playlist backups continue to omit guide data. If the cache file is missing,
the next import recreates it. The programme reader uses a separate read-only
connection with the catalogue attached for bindings and access checks. The
writable catalogue connection never attaches the guide.

The shared Node import writer and clear functions live in
`@iptvnator/shared/epg-store`. They use a caller-supplied SQLite connection
and the schema and timestamp helpers here. Desktop cache selection, migration
and connection lifetime stay in Electron. See the [publication contract](../../../docs/architecture/m3u-playlist-module.md#xmltv-import-and-publication).

## Upgrade Compatibility And Migrations

Xtream category selection uses nullable `categories.raw_category_id` and
`content.raw_category_id` text columns. Upgrades leave both NULL because
numeric IDs cannot recover leading zeros. On refresh the catalog records the
exact provider ID for unambiguous rows. A change to a category's raw ID clears
the retained content's evidence until a matching content refresh. A merging
refresh fills this column and `genre` apart from the other provider columns,
in one statement per chunk that leaves the title index alone. Linked
selection requires an exact match between the two IDs. Standalone reads keep
the existing numeric IDs and saved visibility settings.

Xtream Date added sorting uses a nullable `content.catalog_added` timestamp
in milliseconds. Existing rows keep `content.added` for date ordering until the
next catalog refresh. Newly imported undated rows store zero in `catalog_added`.

Xtream movie and series rows keep the provider's genre text in nullable
`content.genre` for the catalog genre bar. The additive migration leaves
existing rows NULL until the next catalog refresh.

Xtream startup refresh records the latest server order in nullable
`categories.provider_order` so retained categories can keep their SQLite IDs.
The additive migration leaves existing rows with NULL and reads them in
insertion order.

An Xtream refresh that merges into the saved rows records their order in
nullable `content.provider_order` (0.27). The additive migration leaves every
existing row with NULL, and readers order by `coalesce(provider_order, id)`,
so an upgraded catalog lists as before until its first merge. The same
release narrows the title index update triggers from `AFTER UPDATE ON content`
to `AFTER UPDATE OF id, title ON content`: a position write then costs one
integer on the row instead of a delete and an insert in the index (0.3 s
instead of 5.5 s per 100,000 rows). `prepareContentTitleFts()` replaces a
stored trigger without the column list at every startup, each in its own
transaction, including the trigger of an index build that an older version
started and this one resumes. An older build opened on such a database
ignores the column and lists by row ID, so items a merge added appear last
until that build refreshes the source, which replaces the rows; it keeps the
narrow triggers, which are correct for its writes too.

M3U automatic EPG import uses nullable `playlists.auto_import_epg`: NULL keeps
the historical default-on behavior, and 0 records an import opt-out. It is
projected by metadata reads without loading the playlist payload. The additive
migration runs before the canonical payload-last rebuild and is safe to repeat.

EPG metadata reads preserve recorded provenance: missing `detected_epg_urls`
decodes as an empty detected set, never as the enabled `epg_urls` list. Legacy
enabled guides remain stored and usable with unknown origin through full reads,
metadata projections and subsequent writes.

Stream passports live in `stream_passports` (`src/lib/stream-passports-table.ts`,
0.27): a new table created by `CREATE TABLE IF NOT EXISTS`, keyed by source,
content type and provider item id, with a foreign key to `playlists` that
deletes its rows with the source. An upgrade only adds the empty table; an
older build opened on the database ignores it.

Users may skip releases. The application must apply every required migration in
dependency order when opening an older database, preserving user data without
requiring intermediate application installations or a database reset. This is
the repository policy in `AGENTS.md`, which `CLAUDE.md` imports.

`src/lib/connection.ts` owns initialization: `createTables()` creates missing
schema objects, then `runMigrations()` applies column/index migrations and
dedicated schema/data upgrades. One-off data migrations can record completion
in `app_state`. Keep existing migration paths when adding new ones.

Xtream favorites are migrated by `src/lib/favorites-table.ts` before legacy
content/category deduplication. The transactional table rebuild backfills typed
provider identity and saved display metadata while retaining favorite IDs,
dates and positions. Duplicate favorites of the same playlist/type/provider ID
collapse to the earliest favorite record. `content_id` becomes nullable with
`ON DELETE SET NULL`; owning playlist deletion still cascades. The legacy
content deduplicator updates references without replacing favorite IDs.
Favorites whose owning playlist was already missing remain stored. The rebuild
temporarily disables foreign-key enforcement outside its transaction, permits
only those pre-existing playlist violations by favorite ID, and rolls back if
it introduces another violation. The original enforcement setting is restored
on both success and failure. The additive `identity_conflict` column also upgrades
already-durable tables without rebuilding them. Its default is false; catalog
reconciliation persists known negative identity evidence independently of missing rows,
and full saved identity confirmation clears it. Repeated initialization preserves it.
Historical upgrade tests include tagged 0.17.1 and 0.19–0.24 schemas, duplicate categories,
orphaned favorites, repeated startup and forced rollbacks. Keep snapshot
migration before content deduplication so the originally favorited row's
metadata survives.

When changing initialization:

- Create required tables before migrating them. `CREATE TABLE IF NOT EXISTS`
  leaves existing columns unchanged.
- Add missing columns before creating indexes or triggers, or running queries,
  that depend on those columns. Put indexes depending on migrated columns in
  `INDEX_MIGRATION_STATEMENTS`, after `COLUMN_MIGRATION_STATEMENTS`, rather than
  in the earlier schema creation phase.
- Preserve existing data and make migrations safe on repeated startup. Record
  completion only after the associated migration succeeds.
- Exercise the actual initialization path with real SQLite and historical
  schema fixtures containing representative playlists, favorites, history, and
  playback positions. Verify both schema changes and preservation of those rows;
  mocked SQL calls alone do not establish upgrade compatibility.
- Include direct upgrades across skipped releases, the previous release, a fresh
  install, and repeated startup. If a release changes migration ordering, cover
  each distinct affected historical schema.

Two startup costs found on a 4 GB profile (3.9M catalog titles, 182
playlists) are guarded in `runMigrations()`, and measured weekly by the
`launch-large` journey on a generated profile of that shape
([performance journeys](../../../docs/architecture/performance-journeys.md#j1-launch-large-launch-to-usable-on-a-large-library)):

- `deduplicateXtreamCache()` returns at once when both unique indexes
  (`src/lib/xtream-cache-unique-indexes.ts`:
  `categories_playlist_type_xtream_unique`,
  `content_category_type_xtream_unique`) exist: they make duplicates
  impossible, and its two `GROUP BY ... HAVING COUNT(*) > 1` scans cost a full
  pass over `content` on every launch otherwise (7.8 s cold on that profile).
  A profile whose unique index could not be created yet still gets the repair.
- `payload` must be the last column of `playlists` (`PLAYLISTS_COLUMNS` in
  `src/lib/playlists-table.ts`): SQLite
  reads a row's columns in order and walks the overflow pages of every column
  before the one it needs, so a column after an M3U payload costs the whole
  payload on each read (`getAppPlaylistMetas` took 4-22 s for 70 MB of
  payloads). Tables created before 0.19 got `payload` appended by `ALTER TABLE`
  with the EPG URL columns after it, and fresh installs up to 0.24 created
  `last_usage` after it; `ensurePlaylistsPayloadLast()` rebuilds such a table
  once (new table, copy, drop, rename, with foreign keys off) and is a no-op
  afterwards. It commits only if the tables referencing playlists hold no more
  foreign key violations than before; rows a legacy profile already orphaned
  do not block it. `src/lib/playlists-table.spec.ts` runs the rebuild and its
  rollback on real SQLite. The rebuild rewrites every payload, about 4 s on
  that profile; later starts open the database in about 40 ms instead of
  5-8 s. Never append a column after `payload`; add it to `PLAYLISTS_COLUMNS`
  before `payload` and to
  `COLUMN_MIGRATION_STATEMENTS`, and the rebuild moves it on the next start.

The desktop app stores an M3U playlist's document in `playlist_payloads`
(`src/lib/playlist-payloads-table.ts`; one row per playlist, foreign key to
`playlists` with `ON DELETE CASCADE`), because SQLite rewrites a whole row
when any column changes: with a 57 MB document in the row, adding a favorite
took 194 ms, and takes 0.07 ms without it. `createTables()` creates the
table for every runtime. `reconcilePlaylistPayloadTable()` is not part of
`runMigrations()`: the Electron main process calls it after `initDatabase()`,
and the self-hosted server never does, so its documents stay in
`playlists.payload`, as do Xtream and Stalker documents everywhere.

`playlist_document_meta` holds an M3U document's fields without its
channels, written by settings, favorites and history changes
(`playlist-document-meta-table.ts`). Where a row exists it supersedes the
fields of the document in `playlist_payloads`; `parseAppPlaylist` takes it
as its second argument. Triggers on `playlist_payloads` delete the row
whenever the document itself is written, so a release that does not know
the table cannot leave stale fields behind. Both are created by
`CREATE_TABLE_STATEMENTS`; there is nothing to migrate, an existing profile
simply has no rows.

`m3u_search_index` and the FTS5 table `m3u_search_fts`
(`m3u-search-index-table.ts`) are the channel index of global search over
M3U playlists, derived from the documents in `playlist_payloads` by the
Electron database worker. Triggers on `playlist_payloads` mark a
playlist's rows stale whenever its document is written or removed. The
tables are created empty by `CREATE_TABLE_STATEMENTS`; other runtimes never
fill or read them.

- The move copies each M3U row's `payload` into the table and sets the column
  to NULL in one transaction. It probes first, so later starts pay one read.
  Moving 71 MB of documents took about 0.5 s; the freed pages are reused, the
  file does not shrink.
- A failure (a lock held by another writer) rolls back, is logged with the
  error message only, and leaves the move for the next start. Readers accept
  either location, the column first.
- Downgrade: an older release reads only the column, so it shows a moved M3U
  playlist without channels until that playlist is refreshed or the newer
  release is started again; nothing is deleted. A document the older release
  writes into the column is newer than the copy in the table: readers use
  it at once, and it replaces the copy on the next move.
- `IPTVNATOR_DISABLE_PLAYLIST_PAYLOAD_TABLE=1` skips the move and writes
  documents to the column again; a table copy that a column document
  supersedes is dropped at start.
- `src/lib/playlist-payloads-table.spec.ts` covers the move on real SQLite.
  The historical upgrade cases (`src/lib/testing/playlist-payload-move-assertions.ts`)
  run it after each upgraded and fresh schema: only the M3U document moves,
  every other playlist column is unchanged, foreign keys and integrity hold,
  and the next `initDatabase()` (payload-last rebuild included) keeps it.

The #1580 index-ordering fix is included in 0.24 through PR #1550.
`src/lib/connection-upgrades.spec.ts` exercises `initDatabase()` with real
SQLite under the Electron runtime, using fresh-install schema snapshots from
tags 0.19–0.24 and a fresh current database. 0.17.1 predates
`categories.hidden` and the EPG, playback-position and download tables, so
`src/lib/connection-upgrade-0-17.spec.ts` upgrades its schema snapshot on its
own: it guards the partial `idx_categories_visible` index staying in
`INDEX_MIGRATION_STATEMENTS`. The `epg_channel_id` column is absent
in 0.19, present from 0.20, and indexed from 0.23. Each case checks current Drizzle
tables, columns/types, and named indexes/uniqueness, as well as preserved user
rows, foreign keys, database integrity, index availability, and repeated startup;
an existing EPG index must keep its definition and root page, and `payload` must
end up as the last `playlists` column (the 0.19 snapshot reaches the current
schema through the ALTER list, so it reproduces an upgraded profile's order). Snapshots live in
`src/lib/testing/fixtures/` and are independent of the current schema, so moving
the index ahead of its column migration makes the 0.19 case fail again.

Releases up to 0.25 created `epg_programs_fts`, an FTS5 index of programme
titles, descriptions and categories, with three triggers on `epg_programs`.
Nothing read it, and the triggers were more than half of an EPG publication's
write-lock time (11.9 s against 6.0 s for 500,000 new programmes).
`dropEpgProgrammeFts()` removes the triggers and the table in one transaction
at the start of `runMigrations()`; it probes `sqlite_master` first, so a
migrated or fresh database pays one read. Dropping the index of 1.5 million
programmes took 30 ms; its pages go to the freelist and the file does not
shrink until they are reused. A lock held by another writer leaves the drop
for the next start. An older release opened on the same profile recreates an
empty index and its triggers, which the next upgrade drops again. The upgrade
cases assert that no `epg_programs_fts` object or `epg_programs` trigger
remains and that programme inserts, updates and deletes still succeed.

Run this coverage with `pnpm nx test database --runInBand`. The Electron UI and
worker upgrade flow is also covered by
`pnpm nx run electron-backend-e2e:e2e-ci--src/legacy-playlist-migration.e2e.ts`.
For an orphaned 0.24 favorites table, initial startup and restart through the
real Electron UI and worker are covered by
`pnpm nx run electron-backend-e2e:e2e-ci--src/favorites-legacy.e2e.ts`.

### Title index rebuild

`src/lib/content-title-fts.ts` owns `content_title_fts`, the trigram index of
`content.title`. Its tokenizer is fixed at CREATE time, so an upgrade that
changes it (0.22 profiles to `remove_diacritics`; 0.19-0.21 profiles never had
the index filled) re-indexes the whole catalog: about 4 s per million titles,
which on the main thread kept a 3.9M-title profile from answering IPC, menus
or window close for about 15 s. `prepareContentTitleFts()` runs in
`runMigrations()`, before the content-mutating migrations:

- The live table's DDL decides, not the marker alone: a `done` marker over an
  unfolded table is rebuilt. A runtime without `remove_diacritics` builds the
  plain tokenizer and leaves the diacritics marker unwritten, so a newer
  SQLite upgrades later. Neither marker is written before the index exists.
- Up to 50,000 titles (`CONTENT_TITLE_FTS_STARTUP_REBUILD_LIMIT`, counted with
  a bounded scan), or with `IPTVNATOR_TITLE_INDEX_REBUILD_AT_STARTUP=1` (kill
  switch, remove after 0.28), the table is recreated and rebuilt in one
  transaction, as before.
- Above that, startup only creates `content_title_fts_next`, a cursor in
  `app_state` (`migration:content-title-fts-build-cursor:v1`) and three
  triggers that keep the new index equal to the rows up to the cursor for
  writes from any connection. After the recovery passes, the main process
  posts `content-title-fts-build` to the database worker, which calls
  `buildContentTitleFtsBatch()` with 5,000 titles per IMMEDIATE transaction
  and yields to its requests between batches. The last call drops the old
  table and triggers, renames the new table, recreates the triggers, deletes
  the cursor and writes the markers in one transaction.
- Search uses the old index until the swap. A 0.22 profile keeps finding
  titles, without diacritic folding. A 0.19-0.21 profile has an empty live
  index, so FTS title search finds nothing until the build completes; its
  live triggers are dropped meanwhile, because an external content index
  cannot detect a `delete` for a row it never held.
- A worker closed or terminated mid-build loses only its open batch. The next
  startup keeps the table and cursor and resumes; a busy database is retried
  three times, then left to the next launch.

`src/lib/content-title-fts.spec.ts` runs the build on real SQLite with
concurrent writes, an interrupted batch, an old runtime, a distrusted marker,
a lost cursor and a failed startup half. Each scenario runs in the Jest
process on `node:sqlite` (through `testing/node-sqlite-connection.ts`, which
is what coverage counts) and under Electron on better-sqlite3;
`connection-upgrades.spec.ts` takes populated 0.21 and 0.22 catalogs
through `initDatabase()`; `apps/electron-backend/src/app/workers/content-title-fts-build.spec.ts`
runs the real worker bundle on a deferred profile.
