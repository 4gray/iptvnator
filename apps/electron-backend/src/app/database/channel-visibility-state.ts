import type BetterSqlite3 from 'better-sqlite3';
import { sql, type SQL } from 'drizzle-orm';
import {
    channelHiddenTest,
    isChannelVisibilityState,
    type ChannelHiddenTest,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from './database.types';

/**
 * Hidden live channels for the reads that run in SQLite.
 *
 * The decisions live in each source's document and include name rules, so no
 * column can hold them: a refresh or an edited rule would leave it stale. A
 * SQL function asks the shared evaluation instead, once per matching row.
 * See docs/architecture/channel-visibility.md.
 */
const HIDDEN_FUNCTION = 'iptvnator_channel_hidden';

const testsByConnection = new WeakMap<
    BetterSqlite3.Database,
    ReadonlyMap<string, ChannelHiddenTest>
>();

/**
 * The Xtream sources that hide anything, by playlist id. One without saved
 * decisions still hides the provider's separator entries.
 */
export function readXtreamHiddenTests(
    sqlite: BetterSqlite3.Database
): ReadonlyMap<string, ChannelHiddenTest> {
    const rows = sqlite
        .prepare(
            `SELECT id, CASE WHEN json_valid(payload)
                THEN json_extract(payload, '$.channelVisibility') END AS state
             FROM playlists
             WHERE type = 'xtream'`
        )
        .all() as { id: string; state: string | null }[];
    const tests = new Map<string, ChannelHiddenTest>();
    for (const { id, state } of rows) {
        const parsed: unknown = state === null ? null : JSON.parse(state);
        const test = channelHiddenTest(
            isChannelVisibilityState(parsed) ? parsed : null
        );
        if (test) tests.set(id, test);
    }
    return tests;
}

export function xtreamChannelIdentity(
    xtreamId: unknown,
    title: unknown,
    categoryXtreamId: unknown
) {
    return {
        key: String(xtreamId),
        name: String(title ?? ''),
        category: String(categoryXtreamId),
    };
}

function register(sqlite: BetterSqlite3.Database): void {
    sqlite.function(
        HIDDEN_FUNCTION,
        (playlistId, xtreamId, title, categoryXtreamId) =>
            testsByConnection.get(sqlite)?.get(String(playlistId))?.(
                xtreamChannelIdentity(xtreamId, title, categoryXtreamId)
            )
                ? 1
                : 0
    );
}

/**
 * An `AND` condition that leaves out hidden live channels, or nothing while
 * no source hides any. The query must alias `content` as `c` and
 * `categories` as `cat`, unless it passes its own columns.
 */
export function visibleChannelSql(
    db: AppDatabase,
    columns?: { content: SQL; categories: SQL }
): SQL | undefined {
    const sqlite = (db as unknown as { $client?: BetterSqlite3.Database })
        .$client;
    if (typeof sqlite?.function !== 'function') return undefined;
    const tests = readXtreamHiddenTests(sqlite);
    if (!testsByConnection.has(sqlite)) register(sqlite);
    testsByConnection.set(sqlite, tests);
    if (tests.size === 0) return undefined;
    const content = columns?.content ?? sql.raw('c');
    const categories = columns?.categories ?? sql.raw('cat');
    return sql`(${content}.type <> 'live' OR ${sql.raw(HIDDEN_FUNCTION)}(${categories}.playlist_id, ${content}.xtream_id, ${content}.title, ${categories}.xtream_id) = 0)`;
}
