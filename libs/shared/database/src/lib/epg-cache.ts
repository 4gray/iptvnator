import type BetterSqlite3 from 'better-sqlite3';
import { notifyDatabaseConnectionOpened } from './connection-observer';
import { prepareSmallEpgStartSearchIndex } from './epg-start-index';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
    registerEpgChannelKeyFoldFunction,
    registerEpgTimestampFunction,
} from './epg-time';

// Kept separate so the XMLTV worker can create its cache without loading
// the main-process database module or its eager native dependencies.
export const EPG_CACHE_SCHEMA = [
    // EPG tables
    `CREATE TABLE IF NOT EXISTS epg_channels (
      id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      icon_url TEXT,
      url TEXT,
      source_url TEXT NOT NULL,
      updated_at TEXT DEFAULT (datetime('now'))
  )`,
    `CREATE TABLE IF NOT EXISTS epg_channel_sources (
      channel_id TEXT NOT NULL,
      source_url TEXT NOT NULL,
      display_name TEXT NOT NULL,
      icon_url TEXT,
      url TEXT,
      updated_at TEXT DEFAULT (datetime('now')),
      write_order INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (channel_id, source_url),
      FOREIGN KEY (channel_id) REFERENCES epg_channels(id) ON DELETE CASCADE
  )`,
    `CREATE INDEX IF NOT EXISTS idx_epg_channel_sources_source ON epg_channel_sources(source_url)`,
    `CREATE TABLE IF NOT EXISTS epg_channel_names (
      channel_id TEXT NOT NULL,
      source_url TEXT NOT NULL,
      display_name TEXT NOT NULL,
      PRIMARY KEY (channel_id, source_url, display_name),
      FOREIGN KEY (channel_id, source_url)
        REFERENCES epg_channel_sources(channel_id, source_url) ON DELETE CASCADE
  )`,
    `CREATE INDEX IF NOT EXISTS idx_epg_channel_names_source ON epg_channel_names(source_url)`,
    `CREATE INDEX IF NOT EXISTS idx_epg_channel_names_display_name ON epg_channel_names(display_name)`,
    `CREATE INDEX IF NOT EXISTS idx_epg_channel_sources_name ON epg_channel_sources(display_name, source_url)`,
    `CREATE TABLE IF NOT EXISTS epg_programs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id TEXT NOT NULL,
      start TEXT NOT NULL,
      stop TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      category TEXT,
      icon_url TEXT,
      rating TEXT,
      episode_num TEXT,
      source_url TEXT,
      FOREIGN KEY (channel_id) REFERENCES epg_channels(id) ON DELETE CASCADE
  )`,
    // EPG indexes
    `CREATE INDEX IF NOT EXISTS idx_epg_channels_source ON epg_channels(source_url)`,
    `CREATE INDEX IF NOT EXISTS idx_epg_channels_name ON epg_channels(display_name)`,
    `CREATE INDEX IF NOT EXISTS idx_epg_programs_channel ON epg_programs(channel_id)`,
    `CREATE INDEX IF NOT EXISTS idx_epg_programs_start ON epg_programs(start)`,
    `CREATE INDEX IF NOT EXISTS idx_epg_programs_stop ON epg_programs(stop)`,
    `CREATE INDEX IF NOT EXISTS idx_epg_programs_time_range ON epg_programs(channel_id, start, stop)`,
];

// These depend on the source_url migration on existing profiles.
export const EPG_CACHE_SOURCE_INDEXES = [
    `CREATE INDEX IF NOT EXISTS idx_epg_programs_source ON epg_programs(source_url)`,
    `CREATE INDEX IF NOT EXISTS idx_epg_programs_source_time_range ON epg_programs(source_url, channel_id, start, stop)`,
];

export {
    CREATE_EPG_START_INSTANT_INDEX,
    hasEpgStartSearchIndex,
} from './epg-start-index';

export const EPG_PROGRAM_SOURCE_URL_BACKFILL_MIGRATION_KEY =
    'migration:epg-program-source-url-backfill:v1';
export const EPG_CACHE_KEY = 'epg-cache:v1';

export function epgCacheReady(cache: BetterSqlite3.Database): boolean {
    return Boolean(
        cache
            .prepare(
                "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='epg_cache_version'"
            )
            .get() &&
        cache.prepare('SELECT 1 FROM epg_cache_version WHERE version=1').get()
    );
}

type Sqlite = BetterSqlite3.Database;
const readers = new WeakMap<Sqlite, Sqlite>();

export function epgCachePath(catalog: Sqlite, id: string): string {
    if (!/^[a-f0-9]{32}$/.test(id))
        throw new Error('Invalid EPG cache identifier');
    return join(dirname(catalog.name), `epg-${id}.db`);
}

export function activeEpgPath(catalog: Sqlite): string | undefined {
    if (
        catalog.memory ||
        !catalog.name ||
        !catalog
            .prepare("SELECT 1 FROM sqlite_schema WHERE name = 'app_state'")
            .get()
    ) {
        return undefined;
    }
    const id = catalog
        .prepare<[string], string>('SELECT value FROM app_state WHERE key = ?')
        .pluck()
        .get(EPG_CACHE_KEY);
    return id ? epgCachePath(catalog, id) : undefined;
}

// Retry optional startup indexing on the file that actually serves searches.
export function prepareGuideSearchIndex(catalog: Sqlite): void {
    const path = activeEpgPath(catalog);
    if (!path) return prepareSmallEpgStartSearchIndex(catalog);
    if (!existsSync(path)) return;
    const Database = catalog.constructor as typeof BetterSqlite3;
    const cache = new Database(path, { fileMustExist: true, timeout: 0 });
    try {
        if (epgCacheReady(cache)) prepareSmallEpgStartSearchIndex(cache);
    } finally {
        cache.close();
    }
}

// A read-only connection can join the catalogue for mappings, parental
// locks and playlist metadata. Never attach the guide to a catalogue writer:
// SQLite BEGIN IMMEDIATE also locks writable attached databases.
export function epgReader(
    catalog: Sqlite,
    verbose?: (sql?: unknown) => void
): Sqlite {
    const existing = readers.get(catalog);
    if (existing?.open) return existing;
    const path = activeEpgPath(catalog);
    if (!path || !existsSync(path)) return catalog;
    const Database = catalog.constructor as typeof BetterSqlite3;
    const reader = new Database(path, {
        readonly: true,
        fileMustExist: true,
        verbose,
    });
    try {
        notifyDatabaseConnectionOpened(reader);
        if (!epgCacheReady(reader)) {
            reader.close();
            return catalog;
        }
        reader.prepare('ATTACH DATABASE ? AS catalog').run(catalog.name);
        reader.pragma('cache_size = -64000');
        reader.pragma('mmap_size = 268435456');
        reader.pragma('temp_store = FILE');
        registerEpgTimestampFunction(reader);
        registerEpgChannelKeyFoldFunction(reader);
        readers.set(catalog, reader);
        return reader;
    } catch (error) {
        reader.close();
        throw error;
    }
}

export function closeEpgReader(catalog: Sqlite): void {
    readers.get(catalog)?.close();
    readers.delete(catalog);
}
