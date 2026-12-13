# Storage usage

Settings > Storage shows how much disk space the desktop app uses, split by
part, and lets the user free the parts that can be rebuilt. It is Electron
only: the section is hidden unless the preload bridge exposes all four
`storage*` methods (`RuntimeCapabilitiesService.supportsStorageUsage`).

## Parts

| Part          | Source of the number                                   | Action in the section                    |
| ------------- | ------------------------------------------------------ | ---------------------------------------- |
| `xtream`      | catalog tables, split per account by row count         | "Clear catalog" per account              |
| `m3u`         | playlist rows plus documents in `playlist_payloads`    | none (delete the playlist instead)       |
| `stalker`     | portal rows; catalogs are not stored                   | none                                     |
| `epg`         | EPG tables, split per source URL by programme count    | clear all, or one source                 |
| `tmdb`        | `tmdb_metadata`                                        | clear                                    |
| `personal`    | favorites, history, positions, profiles, app state     | none, by design                          |
| `db-free`     | freelist pages plus the WAL file                       | "Compact"                                |
| `image-cache` | browser cache: HTTP cache, `Code Cache`, `GPUCache`    | clear                                    |
| `downloads`   | sizes of available download and recording files        | link to the Downloads page               |

The `image-cache` part is labelled "Browser cache". The HTTP cache size comes
from `session.getCacheSize()`; the compiled-script and GPU shader folders are
walked on disk under `session.storagePath` (`storage-browser-cache.ts`). Only
folders the session can clear are counted, so the number drops to near zero
after a clear.

Per-account and per-source numbers are estimates (`estimated: true`): `dbstat`
gives exact bytes per table, and the table total is shared out by row count.
The UI prefixes those numbers with "about".

Downloads and recordings are added in the renderer from the existing
`downloadsGetList` / `recordingsGetList` bridge calls, so the main process does
not walk the download folders.

## Flow

1. The renderer calls `storageGetUsage()` when the section opens and after
   every action. Nothing is measured on app start.
2. `events/storage.events.ts` asks the DB worker for `DB_GET_STORAGE_USAGE`
   (`storage-usage.operations.ts`), then adds the browser cache size, the free
   bytes of the data volume and the data directory path.
3. `SettingsStorageFacade` merges the downloads part and builds the view
   (`settings-storage.utils.ts`). `buildStorageReclaim` picks the "Can free"
   shortcuts above the list: browser cache, unused database space and TMDB
   metadata, each only from 16 MB. Catalogs, guides and downloads are left
   out because clearing them costs a re-download or a file. A shortcut runs
   the same action as its row.

## Clearing

The section reuses the existing clear paths and adds no second delete
implementation:

- EPG: `EpgRuntimeBridgeService.clearEpgData` / `clearEpgDataForSource`.
- TMDB: `TmdbCacheService.clear`.
- Xtream catalog: `XtreamRefreshFlowService.clearCatalog`, the first half of the
  refresh flow. It parks favorites, history and positions exactly like a
  refresh, deletes the catalog, moves the playlist update date and does not
  navigate. The new update date makes an account that is already open in the
  session bootstrap again, so opening it imports the catalog and restores the
  parked data.
- Browser cache: `clearCache()`, `clearCodeCaches({})` and
  `clearStorageData({ storages: ['shadercache'] })` on the default session.

Deleting rows does not shrink the SQLite file. After a clear, the facade
re-measures and, when reclaimable space is at least 32 MB, runs
`storageCompactDatabase()` automatically. The "Compact" action on the
reclaimable row runs the same call on demand.

## Compaction

`compactDatabase` runs on the worker's writer connection:

1. Refuses with `no-space` when the volume has less free space than the live
   database size (VACUUM writes a full copy first).
2. Refuses with `no-space` when the system temp volume has less free space
   than the live database size, then switches `temp_store` to `FILE` so the
   temporary copy goes to a file there and not to memory. The copy cannot be
   moved next to the database: a worker thread's `process.env` is a copy that
   native `getenv("SQLITE_TMPDIR")` never reads, and `PRAGMA
   temp_store_directory` changes a process-wide pointer that is unsafe while
   the EPG and search workers use SQLite.
3. Runs `VACUUM`, then `wal_checkpoint(TRUNCATE)`, then restores `temp_store`.
4. Maps `SQLITE_BUSY` to status `busy`; the UI asks the user to retry later.

Other connections (EPG worker, read-only search worker, main) are not paused;
compaction relies on the SQLite busy timeout.

## Validation

- `storage-usage.operations.spec.ts` runs against a real temporary SQLite file.
- `storage.events.spec.ts`, `storage-browser-cache.spec.ts`,
  `settings-storage.utils.spec.ts`, `settings-storage-section.component.spec.ts`,
  `settings-storage.facade.spec.ts` and the `clearCatalog` cases in
  `xtream-refresh-flow.service.spec.ts`.
- The worker and preload contract specs cover the new operations and bridge
  methods.
