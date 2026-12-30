import { createHash } from 'node:crypto';
import type BetterSqlite3 from 'better-sqlite3';
import { normalizeTitleKeys } from '@iptvnator/shared/interfaces';
import type { LibrarySyncStatus } from '@iptvnator/shared/interfaces';
import { catalogGenreMask } from '@iptvnator/shared/interfaces/catalog-genres';
import {
    createCatalogLabelReader,
    type CatalogLabelReader,
} from '@iptvnator/shared/interfaces/catalog-labels';
import { libraryVisibilityState } from './library-index.predicate';
import {
    beginLibraryBulkBuild,
    ensureLibraryIndex,
    finishLibraryBulkBuildStep,
    isLibraryBulkBuild,
    LIBRARY_INDEX_VERSION,
    libraryIndexChanged,
} from './library-index.schema';
import {
    isStalkerCopyBeingFilled,
    readStalkerRows,
    stalkerSourceStamp,
} from './library-index.stalker';

/**
 * Brings the Library index in step with the saved catalogs, one short
 * transaction per call so the worker keeps answering in between.
 *
 * A source is read again when its stamp changed: row and category counts
 * and a few sums that move when titles, dates or genres do. The label
 * reader learns a source's own tags from all of its rows, so a source is
 * always rebuilt whole. Sources that left the app are removed first.
 *
 * A source takes part with an Xtream catalog or with a finished local copy
 * of a Stalker one.
 */
const BATCH_ROWS = 5_000;
const QUALITY_RANK = { SD: 1, HD: 2, FHD: 3, '4K': 4 } as const;
const TRAILING_YEAR = /\s*[([]?\s*(?:19|20)\d{2}\s*[)\]]?\s*$/;

const SOURCES = `(p.type = 'xtream' OR EXISTS (
    SELECT 1 FROM stalker_catalog_state s
    WHERE s.playlist_id = p.id AND s.completed_at IS NOT NULL))`;

export interface LibrarySourceRow {
    readonly id: number;
    readonly title: string;
    readonly categoryId: number;
    readonly type: string;
    readonly xtreamId: number;
    readonly rating: string | null;
    readonly added: number;
    readonly releaseYear: number | null;
    readonly genre: string | null;
    /** Stalker rows only, see `library-index.schema.ts`. */
    readonly providerId?: string;
    readonly names?: string;
    /** What the source as a whole is in, for titles that name nothing. */
    readonly sourceLanguage?: string | null;
    /** The year the source lists beside the title. */
    readonly listedYear?: number;
}

interface CurrentBuild {
    readonly src: number;
    readonly stamp: string;
    readonly rows: readonly LibrarySourceRow[];
    readonly reader: CatalogLabelReader;
    offset: number;
}

/** 52 bits of two FNV-1a passes: exact in a JS number and in SQLite. */
function libraryKey(kind: number, base: string, year: number): number {
    const text = `${kind}|${base}|${year}`;
    let low = 0x811c9dc5;
    let high = 0x01000193;
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        low = Math.imul(low ^ code, 0x01000193);
        high = Math.imul(high ^ code, 0x85ebca6b) ^ (high >>> 13);
    }
    return ((high >>> 12) & 0xfffff) * 0x100000000 + (low >>> 0);
}

function displayTitle(cleaned: string, raw: string): string {
    const title = cleaned.replace(TRAILING_YEAR, '').trim();
    return title || cleaned.trim() || raw;
}

export class LibraryIndexBuilder {
    private current: CurrentBuild | null = null;

    constructor(private readonly batchRows = BATCH_ROWS) {}

    /** One unit of work; `cursor` is the position the last call returned. */
    step(sqlite: BetterSqlite3.Database, cursor = 0): LibrarySyncStatus {
        ensureLibraryIndex(sqlite);
        if (this.current) {
            this.writeBatch(sqlite, this.current);
            return this.status(sqlite, cursor, false);
        }
        if (this.removeLeftSource(sqlite)) {
            return this.status(sqlite, cursor, false);
        }
        const playlists = sqlite
            .prepare(
                `SELECT p.id, p.type = 'xtream' AS xtream
                 FROM playlists p WHERE ${SOURCES} ORDER BY p.id`
            )
            .all() as { id: string; xtream: number }[];
        for (let at = cursor; at < playlists.length; at++) {
            if (this.start(sqlite, playlists[at].id, !playlists[at].xtream)) {
                return this.status(sqlite, at, false, playlists.length);
            }
        }
        const done =
            !isLibraryBulkBuild(sqlite) || finishLibraryBulkBuildStep(sqlite);
        return this.status(sqlite, playlists.length, done, playlists.length);
    }

    private status(
        sqlite: BetterSqlite3.Database,
        cursor: number,
        done: boolean,
        sources?: number
    ): LibrarySyncStatus {
        const count = (sql: string) =>
            (sqlite.prepare(sql).get() as { n: number }).n;
        return {
            done,
            ready: !isLibraryBulkBuild(sqlite),
            cursor,
            sources:
                sources ??
                count(`SELECT count(*) n FROM playlists p WHERE ${SOURCES}`),
            checkedSources: cursor,
            stalkerPlaylistIds: (
                sqlite
                    .prepare(
                        `SELECT p.id FROM playlists p
                         WHERE p.type != 'xtream' AND ${SOURCES} ORDER BY p.id`
                    )
                    .all() as { id: string }[]
            ).map((playlist) => playlist.id),
            visibility: done
                ? createHash('sha1')
                      .update(libraryVisibilityState(sqlite))
                      .digest('hex')
                : '',
            // Counting every row on every step would cost more than the step.
            items: count(
                done
                    ? 'SELECT count(*) n FROM library_items'
                    : 'SELECT coalesce(max(id), 0) n FROM library_items'
            ),
        };
    }

    private removeLeftSource(sqlite: BetterSqlite3.Database): boolean {
        const left = sqlite
            .prepare(
                `SELECT s.no FROM library_sources s
                 WHERE NOT EXISTS (SELECT 1 FROM playlists p
                                   WHERE p.id = s.playlist_id AND ${SOURCES})
                 LIMIT 1`
            )
            .get() as { no: number } | undefined;
        if (!left) return false;
        sqlite.transaction(() => {
            sqlite
                .prepare('DELETE FROM library_items WHERE src = ?')
                .run(left.no);
            sqlite
                .prepare('DELETE FROM library_categories WHERE src = ?')
                .run(left.no);
            sqlite
                .prepare('DELETE FROM library_sources WHERE no = ?')
                .run(left.no);
        })();
        libraryIndexChanged();
        return true;
    }

    /** Claims a source whose catalog changed; false when it is current. */
    private start(
        sqlite: BetterSqlite3.Database,
        playlistId: string,
        stalker: boolean
    ): boolean {
        const stamp = stalker
            ? `${LIBRARY_INDEX_VERSION}:${stalkerSourceStamp(sqlite, playlistId)}`
            : sourceStamp(sqlite, playlistId);
        const known = sqlite
            .prepare(
                'SELECT no, stamp FROM library_sources WHERE playlist_id = ?'
            )
            .get(playlistId) as { no: number; stamp: string } | undefined;
        if (known?.stamp === stamp) return false;
        if (
            stalker &&
            known?.stamp &&
            isStalkerCopyBeingFilled(sqlite, playlistId)
        ) {
            return false;
        }

        const categories = new Map<number, string>();
        const named = sqlite
            .prepare(
                `SELECT id, name FROM categories
                 WHERE playlist_id = ? AND type IN ('movies', 'series')`
            )
            .all(playlistId) as { id: number; name: string }[];
        named.forEach((category) => categories.set(category.id, category.name));
        const saved = sqlite
            .prepare(
                `SELECT c.id, c.title, c.category_id AS categoryId, c.type,
                        c.xtream_id AS xtreamId, c.rating,
                        coalesce(c.catalog_added,
                                 CAST(c.added AS INTEGER) * 1000, 0) AS added,
                        c.release_year AS releaseYear, c.genre
                 FROM categories cat CROSS JOIN content c
                 WHERE cat.playlist_id = ? AND c.category_id = cat.id
                   AND c.type IN ('movie', 'series')`
            )
            .all(playlistId) as LibrarySourceRow[];

        const empty =
            sqlite.prepare('SELECT 1 FROM library_items LIMIT 1').get() ===
            undefined;
        if (
            empty &&
            (stalker || saved.length > 0) &&
            !isLibraryBulkBuild(sqlite)
        ) {
            beginLibraryBulkBuild(sqlite);
        }
        const { src, rows } = sqlite.transaction(() => {
            let no = known?.no;
            if (no === undefined) {
                no = Number(
                    sqlite
                        .prepare(
                            'INSERT INTO library_sources (playlist_id) VALUES (?)'
                        )
                        .run(playlistId).lastInsertRowid
                );
            } else {
                // Empty stamp: a build the app's exit interrupts starts over.
                sqlite
                    .prepare(
                        `UPDATE library_sources SET stamp = '' WHERE no = ?`
                    )
                    .run(no);
                sqlite
                    .prepare('DELETE FROM library_items WHERE src = ?')
                    .run(no);
            }
            return {
                src: no,
                rows: stalker ? readStalkerRows(sqlite, no, playlistId) : saved,
            };
        })();
        this.current = {
            src,
            stamp,
            rows,
            reader: createCatalogLabelReader(categories, rows),
            offset: 0,
        };
        return true;
    }

    private writeBatch(
        sqlite: BetterSqlite3.Database,
        build: CurrentBuild
    ): void {
        const insert = sqlite.prepare(
            `INSERT INTO library_items
                (src, kind, content_id, xtream_id, category_id, title, key,
                 year, lang, sub, quality, genres, added, rating,
                 provider_id, names)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        const end = Math.min(build.offset + this.batchRows, build.rows.length);
        sqlite.transaction(() => {
            for (let i = build.offset; i < end; i++) {
                const row = build.rows[i];
                const labels = build.reader.read(row.title, row.categoryId);
                const keys = normalizeTitleKeys(labels.title);
                // `release_year` is learned when a title's page is opened, for
                // that copy alone: shown, but never part of the identity.
                const namedYear =
                    labels.year || keys.trailingYear || row.listedYear || 0;
                const year = namedYear || row.releaseYear || 0;
                const kind = row.type === 'series' ? 1 : 0;
                insert.run(
                    build.src,
                    kind,
                    row.id,
                    row.xtreamId,
                    row.categoryId,
                    displayTitle(labels.title, row.title),
                    libraryKey(
                        kind,
                        keys.base || row.title.toLowerCase(),
                        namedYear
                    ),
                    year,
                    labels.language ??
                        (labels.subtitles ? null : row.sourceLanguage) ??
                        null,
                    labels.subtitles,
                    labels.quality ? QUALITY_RANK[labels.quality] : 0,
                    row.genre ? catalogGenreMask(row.genre) : 0,
                    Number(row.added) || 0,
                    Number.parseFloat(row.rating ?? '') || 0,
                    row.providerId ?? null,
                    row.names ?? null
                );
            }
            if (end >= build.rows.length) {
                sqlite
                    .prepare(
                        'UPDATE library_sources SET stamp = ? WHERE no = ?'
                    )
                    .run(build.stamp, build.src);
            }
        })();
        libraryIndexChanged();
        build.offset = end;
        if (end >= build.rows.length) this.current = null;
    }
}

const hashers = new WeakSet<BetterSqlite3.Database>();

/** FNV-1a over the columns the index is built from, as one row's mark. */
function withRowHash(sqlite: BetterSqlite3.Database): void {
    if (hashers.has(sqlite)) return;
    sqlite.function(
        'library_row_hash',
        { deterministic: true, varargs: true },
        (...values: unknown[]) => {
            const text = values.join('\u0001');
            let hash = 2166136261;
            for (let i = 0; i < text.length; i++) {
                hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
            }
            return hash >>> 0;
        }
    );
    hashers.add(sqlite);
}

/**
 * What a source looked like when it was read. A refresh rewrites changed
 * rows in place, so the mark covers every value the index takes from a
 * row, not just how many rows there are. Except `release_year`: opening a
 * title fills it in, and that must not read the whole source again.
 */
function sourceStamp(
    sqlite: BetterSqlite3.Database,
    playlistId: string
): string {
    withRowHash(sqlite);
    const content = sqlite
        .prepare(
            `SELECT count(*) AS n,
                    total(library_row_hash(c.id, c.category_id, c.xtream_id,
                        c.type, c.title, c.genre, c.rating,
                        c.catalog_added, c.added)) AS rows
             FROM categories cat CROSS JOIN content c
             WHERE cat.playlist_id = ? AND c.category_id = cat.id
               AND c.type IN ('movie', 'series')`
        )
        .get(playlistId) as Record<string, number>;
    const categories = sqlite
        .prepare(
            `SELECT count(*) AS n,
                    total(library_row_hash(id, xtream_id, name)) AS rows
             FROM categories
             WHERE playlist_id = ? AND type IN ('movies', 'series')`
        )
        .get(playlistId) as Record<string, number>;
    return [
        LIBRARY_INDEX_VERSION,
        content.n,
        content.rows,
        categories.n,
        categories.rows,
    ].join(':');
}
