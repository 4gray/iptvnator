import { sql } from 'drizzle-orm';
import {
    STALKER_CATALOG_TYPES,
    stalkerCatalogNewSince,
    type StalkerCatalogPageResult,
    type StalkerCatalogPageWrite,
    type StalkerCatalogStatus,
    type StalkerCatalogType,
    type StalkerCatalogTypeState,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';

/**
 * Local copy of a Stalker catalog. Raw SQL on purpose: the tables are created
 * in `stalker-catalog-table.ts` and have no Drizzle model, which keeps them
 * out of the shared schema namespace until something reads them through it.
 */

const STATUSES: readonly StalkerCatalogStatus[] = [
    'queued',
    'running',
    'stopped',
    'complete',
    'refused',
    'failed',
];

/** A portal page is a few dozen rows; this only bounds a broken caller. */
const MAX_ITEMS_PER_PAGE = 2000;

interface StateRow {
    type: StalkerCatalogType;
    status: StalkerCatalogStatus;
    run: number;
    next_page: number;
    total: number | null;
    completed_at: string | null;
    updated_at: string | null;
    loaded: number;
    stored: number;
}

const isPlaylistId = (value: unknown): value is string =>
    typeof value === 'string' && value !== '';

const positiveInt = (value: unknown, fallback: number): number =>
    Number.isSafeInteger(value) && (value as number) > 0
        ? (value as number)
        : fallback;

/** The crawl position per content type; empty when there is no local copy. */
export async function getStalkerCatalogState(
    db: AppDatabase,
    playlistId: string
): Promise<StalkerCatalogTypeState[]> {
    if (!isPlaylistId(playlistId)) {
        return [];
    }
    const rows = (await db.all(sql`
        SELECT s.type, s.status, s.run, s.next_page, s.total, s.completed_at,
            s.updated_at,
            (SELECT COUNT(*) FROM stalker_catalog_items i
              WHERE i.playlist_id = s.playlist_id AND i.type = s.type
                AND i.run = s.run) AS loaded,
            (SELECT COUNT(*) FROM stalker_catalog_items i
              WHERE i.playlist_id = s.playlist_id AND i.type = s.type) AS stored
        FROM stalker_catalog_state s
        WHERE s.playlist_id = ${playlistId}
    `)) as StateRow[];
    const counts = await categoryCounts(db, playlistId, rows);
    const fresh = await categoryCounts(
        db,
        playlistId,
        rows,
        stalkerCatalogNewSince()
    );
    return STALKER_CATALOG_TYPES.flatMap((type) => {
        const row = rows.find((candidate) => candidate.type === type);
        return row
            ? [
                  {
                      type,
                      status: row.status,
                      run: row.run,
                      nextPage: row.next_page,
                      total: row.total,
                      loaded: row.loaded,
                      stored: row.stored,
                      completedAt: row.completed_at,
                      checkedAt: row.updated_at,
                      ...(counts.has(type)
                          ? { categoryCounts: counts.get(type) }
                          : {}),
                      ...(fresh.has(type)
                          ? { newCounts: fresh.get(type) }
                          : {}),
                  },
              ]
            : [];
    });
}

/**
 * Titles per category, only for a type with a finished full pass: an
 * unfinished copy would show counts that are too low. With `newSince`, only
 * the titles first met at or after that ISO time.
 */
async function categoryCounts(
    db: AppDatabase,
    playlistId: string,
    rows: readonly StateRow[],
    newSince?: string
): Promise<Map<StalkerCatalogType, Record<string, number>>> {
    const counts = new Map<StalkerCatalogType, Record<string, number>>();
    for (const row of rows) {
        if (row.completed_at === null) continue;
        const groups = (await db.all(sql`
            SELECT COALESCE(category_id, '') AS category_id, COUNT(*) AS n
            FROM stalker_catalog_items
            WHERE playlist_id = ${playlistId} AND type = ${row.type}
                ${newSince ? sql`AND first_seen >= ${newSince}` : sql``}
            GROUP BY COALESCE(category_id, '')
        `)) as { category_id: string; n: number }[];
        counts.set(
            row.type,
            Object.fromEntries(groups.map((g) => [g.category_id, g.n]))
        );
    }
    return counts;
}

/**
 * Stores one page and the position reached after it, as ONE transaction: a
 * position ahead of its rows would skip them on resume, and rows ahead of
 * their position are only read again.
 *
 * A page that completes the pass also drops the rows the pass did not see:
 * those are the titles the portal has removed since. A pass that ended early
 * (`keepUnseen`) has not looked for them: its unseen rows join the pass, and
 * `completed_at` keeps the time of the last full pass.
 *
 * `known` counts the page's titles an earlier pass had stored, which is how
 * a refresh notices that it has reached what the copy already holds.
 *
 * A title inserted while the type has a finished copy gets `first_seen`:
 * the first full pass marks nothing, and an update never changes it.
 */
export async function saveStalkerCatalogPage(
    db: AppDatabase,
    playlistId: string,
    page: StalkerCatalogPageWrite
): Promise<StalkerCatalogPageResult> {
    if (
        !isPlaylistId(playlistId) ||
        !STALKER_CATALOG_TYPES.includes(page?.type) ||
        !STATUSES.includes(page?.status)
    ) {
        return { success: false };
    }
    const run = positiveInt(page.run, 1);
    const nextPage = positiveInt(page.nextPage, 1);
    const total =
        Number.isSafeInteger(page.total) && (page.total as number) >= 0
            ? page.total
            : null;
    const items = (Array.isArray(page.items) ? page.items : [])
        .filter(
            (item) =>
                typeof item?.providerId === 'string' && item.providerId !== ''
        )
        .slice(0, MAX_ITEMS_PER_PAGE);
    const now = new Date().toISOString();
    const isComplete = page.status === 'complete';
    const keepUnseen = isComplete && page.keepUnseen === true;
    let known = 0;

    db.transaction((tx) => {
        const finished = tx.get(sql`
            SELECT completed_at FROM stalker_catalog_state
            WHERE playlist_id = ${playlistId} AND type = ${page.type}
        `) as { completed_at: string | null } | undefined;
        const firstSeen = finished?.completed_at ? now : null;
        if (items.length > 0) {
            const ids = sql.join(
                items.map((item) => sql`${item.providerId}`),
                sql`, `
            );
            const row = tx.get(sql`
                SELECT COUNT(*) AS known FROM stalker_catalog_items
                WHERE playlist_id = ${playlistId} AND type = ${page.type}
                    AND run < ${run} AND provider_id IN (${ids})
            `) as { known: number } | undefined;
            known = row?.known ?? 0;
        }
        for (const item of items) {
            // `.run()`: a deferred `.execute()` would be a silent no-op
            // inside this synchronous better-sqlite3 transaction.
            tx.run(sql`
                INSERT INTO stalker_catalog_items
                    (playlist_id, type, provider_id, title, category_id, added, run, payload, first_seen)
                VALUES (${playlistId}, ${page.type}, ${item.providerId},
                    ${String(item.title ?? '')}, ${item.categoryId ?? null},
                    ${item.added ?? null}, ${run},
                    ${JSON.stringify(item.payload ?? null)}, ${firstSeen})
                ON CONFLICT (playlist_id, type, provider_id) DO UPDATE SET
                    title = excluded.title,
                    category_id = excluded.category_id,
                    added = excluded.added,
                    run = excluded.run,
                    payload = excluded.payload
            `);
        }
        if (keepUnseen) {
            tx.run(sql`
                UPDATE stalker_catalog_items SET run = ${run}
                WHERE playlist_id = ${playlistId} AND type = ${page.type}
                    AND run < ${run}
            `);
        } else if (isComplete) {
            tx.run(sql`
                DELETE FROM stalker_catalog_items
                WHERE playlist_id = ${playlistId} AND type = ${page.type}
                    AND run < ${run}
            `);
        }
        tx.run(sql`
            INSERT INTO stalker_catalog_state
                (playlist_id, type, status, run, next_page, total, completed_at, updated_at)
            VALUES (${playlistId}, ${page.type}, ${page.status}, ${run},
                ${nextPage}, ${total},
                ${isComplete && !keepUnseen ? now : null}, ${now})
            ON CONFLICT (playlist_id, type) DO UPDATE SET
                status = excluded.status,
                run = excluded.run,
                next_page = excluded.next_page,
                total = COALESCE(excluded.total, stalker_catalog_state.total),
                completed_at = COALESCE(excluded.completed_at, stalker_catalog_state.completed_at),
                updated_at = excluded.updated_at
        `);
    });

    return { success: true, known };
}

/** Removes the local copy; the source is read from the network again. */
export async function clearStalkerCatalog(
    db: AppDatabase,
    playlistId: string
): Promise<{ success: boolean }> {
    if (!isPlaylistId(playlistId)) {
        return { success: false };
    }
    db.transaction((tx) => {
        tx.run(
            sql`DELETE FROM stalker_catalog_items WHERE playlist_id = ${playlistId}`
        );
        tx.run(
            sql`DELETE FROM stalker_catalog_state WHERE playlist_id = ${playlistId}`
        );
    });
    return { success: true };
}
