import type Database from 'better-sqlite3';
import { statfsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname } from 'node:path';
import type {
    CompactDatabaseResult,
    DatabaseStorageUsage,
    StoragePart,
    StoragePartItem,
    StoragePartKind,
} from '@iptvnator/shared/interfaces';

type DatabasePartKind = Exclude<
    StoragePartKind,
    'downloads' | 'image-cache' | 'db-free'
>;

interface PlaylistRow {
    id: string;
    name: string;
    type: string;
    bytes: number;
}

/** Per-row share of the playlists table that is not payload. */
const PLAYLIST_ROW_OVERHEAD_BYTES = 256;
/** Room kept free on top of the two copies a VACUUM writes. */
const COMPACT_HEADROOM_BYTES = 64 * 1024 * 1024;

function fileSize(path: string): number {
    try {
        return statSync(path).size;
    } catch {
        return 0;
    }
}

function databaseFileBytes(filePath: string): number {
    return fileSize(filePath) + fileSize(`${filePath}-wal`);
}

function pragmaNumber(sqlite: Database.Database, name: string): number {
    const rows = sqlite.pragma(name) as Record<string, unknown>[];
    return Number(Object.values(rows[0] ?? {})[0] ?? 0);
}

/** Which part a table, one of its indexes or an FTS shadow table belongs to. */
export function storagePartOfTable(
    table: string
): DatabasePartKind | 'playlists' {
    // Desktop keeps large M3U documents in `playlist_payloads`.
    if (table === 'playlists' || table === 'playlist_payloads')
        return 'playlists';
    if (
        table === 'categories' ||
        table === 'content' ||
        table.startsWith('content_title_fts')
    )
        return 'xtream';
    // Manual channel mappings are the user's own work, not guide data.
    if (table.startsWith('epg_') && table !== 'epg_channel_mappings')
        return 'epg';
    if (table === 'tmdb_metadata') return 'tmdb';
    return 'personal';
}

/** Splits `bytes` across `weights` in proportion; rounding stays in the part. */
function share(bytes: number, weight: number, totalWeight: number): number {
    return totalWeight > 0 ? Math.floor((bytes * weight) / totalWeight) : 0;
}

function measureTables(
    sqlite: Database.Database
): Record<DatabasePartKind | 'playlists', number> {
    const owners = new Map(
        (
            sqlite
                .prepare('SELECT name, tbl_name AS owner FROM sqlite_schema')
                .all() as { name: string; owner: string }[]
        ).map((row) => [row.name, row.owner])
    );
    const totals = {
        xtream: 0,
        m3u: 0,
        stalker: 0,
        epg: 0,
        tmdb: 0,
        personal: 0,
        playlists: 0,
    };
    // Aggregate mode returns one row per b-tree instead of one per page.
    const sizes = sqlite
        .prepare(
            'SELECT name, pgsize AS bytes FROM dbstat WHERE aggregate = TRUE'
        )
        .all() as { name: string; bytes: number }[];
    for (const { name, bytes } of sizes) {
        totals[storagePartOfTable(owners.get(name) ?? name)] += Number(bytes);
    }
    return totals;
}

function countBySource(
    sqlite: Database.Database,
    query: string
): Map<string, number> {
    return new Map(
        (sqlite.prepare(query).all() as { id: string | null; count: number }[])
            .filter((row) => row.id !== null)
            .map((row) => [row.id as string, Number(row.count)])
    );
}

function part(
    kind: StoragePartKind,
    bytes: number,
    items: StoragePartItem[] = [],
    estimated = false
): StoragePart {
    return {
        kind,
        bytes,
        estimated,
        items: items.sort((a, b) => b.bytes - a.bytes),
    };
}

/**
 * Measures the database by part. Reads every b-tree page once, so it takes
 * seconds on a multi-gigabyte file: call it on demand, never at startup.
 */
export function getDatabaseStorageUsage(
    sqlite: Database.Database,
    filePath: string
): DatabaseStorageUsage {
    const pageSize = pragmaNumber(sqlite, 'page_size');
    const freeBytes =
        pragmaNumber(sqlite, 'freelist_count') * pageSize +
        fileSize(`${filePath}-wal`);
    const tables = measureTables(sqlite);

    const hasExternalPayloads =
        sqlite
            .prepare(
                `SELECT 1 FROM sqlite_schema
                 WHERE type = 'table' AND name = 'playlist_payloads'`
            )
            .all().length > 0;
    const external = hasExternalPayloads
        ? `(SELECT LENGTH(CAST(stored.payload AS BLOB))
            FROM playlist_payloads AS stored
            WHERE stored.playlist_id = playlists.id)`
        : 'NULL';
    const playlists = sqlite
        .prepare(
            `SELECT id, name, type,
                LENGTH(CAST(COALESCE(payload, '') AS BLOB))
                    + COALESCE(${external}, 0) AS bytes
             FROM playlists`
        )
        .all() as PlaylistRow[];
    const rowWeight = (row: PlaylistRow) =>
        Number(row.bytes) + PLAYLIST_ROW_OVERHEAD_BYTES;
    const playlistWeight = playlists.reduce(
        (sum, row) => sum + rowWeight(row),
        0
    );
    const rowBytes = (row: PlaylistRow) =>
        share(tables.playlists, rowWeight(row), playlistWeight);

    const catalogCounts = countBySource(
        sqlite,
        `SELECT categories.playlist_id AS id, COUNT(*) AS count
         FROM content
         INNER JOIN categories ON categories.id = content.category_id
         GROUP BY categories.playlist_id`
    );
    const catalogTotal = [...catalogCounts.values()].reduce((a, b) => a + b, 0);
    const sourceItems = (
        matches: (type: string) => boolean,
        catalog: boolean
    ): StoragePartItem[] =>
        playlists
            .filter((row) => matches(row.type))
            .map((row) => {
                const count = catalog ? (catalogCounts.get(row.id) ?? 0) : 0;
                return {
                    id: row.id,
                    label: row.name,
                    bytes:
                        rowBytes(row) +
                        share(tables.xtream, count, catalog ? catalogTotal : 0),
                    ...(catalog ? { count } : {}),
                };
            });
    const xtreamItems = sourceItems((type) => type === 'xtream', true);
    const m3uItems = sourceItems((type) => type.startsWith('m3u'), false);
    const stalkerItems = sourceItems((type) => type === 'stalker', false);
    const sum = (items: StoragePartItem[]) =>
        items.reduce((total, item) => total + item.bytes, 0);

    const programmeCounts = countBySource(
        sqlite,
        `SELECT source_url AS id, COUNT(*) AS count
         FROM epg_programs GROUP BY source_url`
    );
    const programmeTotal = [...programmeCounts.values()].reduce(
        (a, b) => a + b,
        0
    );
    const epgItems = [...programmeCounts].map(([id, count]) => ({
        id,
        label: id,
        bytes: share(tables.epg, count, programmeTotal),
        count,
    }));

    return {
        fileBytes: databaseFileBytes(filePath),
        parts: [
            part(
                'xtream',
                tables.xtream +
                    playlists
                        .filter((row) => row.type === 'xtream')
                        .reduce((total, row) => total + rowBytes(row), 0),
                xtreamItems,
                xtreamItems.length > 1
            ),
            part('m3u', sum(m3uItems), m3uItems),
            part('stalker', sum(stalkerItems), stalkerItems),
            part('epg', tables.epg, epgItems, epgItems.length > 1),
            part('tmdb', tables.tmdb),
            part('personal', tables.personal),
            part('db-free', freeBytes),
        ],
    };
}

function isBusyError(error: unknown): boolean {
    const code = (error as { code?: unknown } | null)?.code;
    return typeof code === 'string' && code.startsWith('SQLITE_BUSY');
}

function freeDiskBytes(directory: string): number | null {
    try {
        const stats = statfsSync(directory);
        return Number(stats.bavail) * Number(stats.bsize);
    } catch {
        return null;
    }
}

/** Points SQLite's temporary files at `directory`; '' restores the default. */
function setTempDirectory(
    sqlite: Database.Database,
    directory: string
): boolean {
    try {
        sqlite.pragma(
            `temp_store_directory = '${directory.replace(/'/g, "''")}'`
        );
        const rows = sqlite.pragma('temp_store_directory') as {
            temp_store_directory?: string;
        }[];
        return (rows[0]?.temp_store_directory ?? '') === directory;
    } catch {
        return false;
    }
}

/**
 * Rewrites the database without its free pages and truncates the WAL.
 *
 * `VACUUM` writes one copy of the live data to a temporary file and a
 * second one through the WAL, so it needs about twice the live size free.
 * The temporary copy must be a file next to the database: the worker's
 * `temp_store = MEMORY` would hold a multi-gigabyte catalog in RAM, and the
 * system temp directory may sit on a small RAM disk.
 */
export function compactDatabase(
    sqlite: Database.Database,
    filePath: string
): CompactDatabaseResult {
    const beforeBytes = databaseFileBytes(filePath);
    const pageSize = pragmaNumber(sqlite, 'page_size');
    const liveBytes =
        (pragmaNumber(sqlite, 'page_count') -
            pragmaNumber(sqlite, 'freelist_count')) *
        pageSize;
    const available = freeDiskBytes(dirname(filePath));
    if (
        available !== null &&
        available < liveBytes * 2 + COMPACT_HEADROOM_BYTES
    ) {
        return { status: 'no-space', beforeBytes, afterBytes: beforeBytes };
    }

    // `SQLITE_TMPDIR` cannot do this: a worker thread's `process.env` is a
    // copy that the native `getenv()` never sees. The pragma is deprecated
    // but process-wide and still compiled in; without it the copy lands in
    // the system temp directory, so that volume needs the room instead.
    const pinned = setTempDirectory(sqlite, dirname(filePath));
    if (!pinned) {
        const tempAvailable = freeDiskBytes(tmpdir());
        if (
            tempAvailable !== null &&
            tempAvailable < liveBytes + COMPACT_HEADROOM_BYTES
        ) {
            return { status: 'no-space', beforeBytes, afterBytes: beforeBytes };
        }
    }
    sqlite.pragma('temp_store = FILE');
    try {
        sqlite.exec('VACUUM');
        // A reader holding the WAL makes the checkpoint report busy instead
        // of throwing; the file is rewritten but the WAL keeps its size.
        const [checkpoint] = sqlite.pragma('wal_checkpoint(TRUNCATE)') as {
            busy?: number;
        }[];
        if (checkpoint?.busy) {
            return {
                status: 'busy',
                beforeBytes,
                afterBytes: databaseFileBytes(filePath),
            };
        }
    } catch (error) {
        if (!isBusyError(error)) throw error;
        return { status: 'busy', beforeBytes, afterBytes: beforeBytes };
    } finally {
        sqlite.pragma('temp_store = MEMORY');
        if (pinned) setTempDirectory(sqlite, '');
    }

    return {
        status: 'compacted',
        beforeBytes,
        afterBytes: databaseFileBytes(filePath),
    };
}
