import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import Database from 'better-sqlite3';

/**
 * Builds the M3U search index of a journey profile with the app's own
 * builder, so the large-library search journey measures a library whose
 * index is ready (the app builds it in the background after the first
 * search or playlist write, which a five-second iteration never reaches).
 *
 * Runs under Electron as Node (`ELECTRON_RUN_AS_NODE=1 electron --import
 * tsx <this file> <workspace root> <profile directory>`), because
 * better-sqlite3 is built for Electron's ABI; `search-large.journey.ts`
 * spawns it. The last line on stdout is the result as JSON, prefixed with
 * `SEARCH_LARGE_INDEX_SEED_PREFIX`. Nothing imports this module.
 */
export const SEARCH_LARGE_INDEX_SEED_PREFIX = 'search-large-index-seed:';
const BUILDER =
    'apps/electron-backend/src/app/database/operations/m3u-search-index-build.operations.ts';

async function main(): Promise<void> {
    const [workspaceRoot, profileDirectory] = process.argv.slice(2);
    if (!workspaceRoot || !profileDirectory) {
        throw new Error('search-large-index-seed-arguments');
    }
    const { M3uSearchIndexBuilder } = (await import(
        pathToFileURL(join(workspaceRoot, BUILDER)).href
    )) as {
        M3uSearchIndexBuilder: new () => {
            step(sqlite: Database.Database): 'pending' | 'idle';
        };
    };
    const sqlite = new Database(
        join(profileDirectory, 'databases', 'iptvnator.db')
    );
    try {
        const startedAt = performance.now();
        const builder = new M3uSearchIndexBuilder();
        let steps = 0;
        while (builder.step(sqlite) === 'pending') {
            steps += 1;
        }
        const { playlists, channels, pending } = sqlite
            .prepare(
                `SELECT count(*) AS playlists,
                        COALESCE(sum(last_rowid - first_rowid + 1), 0) AS channels,
                        COALESCE(sum(state != 0), 0) AS pending
                 FROM m3u_search_index`
            )
            .get() as { playlists: number; channels: number; pending: number };
        sqlite.pragma('wal_checkpoint(TRUNCATE)');
        console.log(
            `${SEARCH_LARGE_INDEX_SEED_PREFIX}${JSON.stringify({
                buildMs: Math.round(performance.now() - startedAt),
                channels,
                pending,
                playlists,
                steps,
            })}`
        );
    } finally {
        sqlite.close();
    }
}

void main().catch((failure: unknown) => {
    console.error(failure);
    process.exit(1);
});
