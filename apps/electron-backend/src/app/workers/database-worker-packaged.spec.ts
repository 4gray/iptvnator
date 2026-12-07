import Database from 'better-sqlite3';
import { buildSync } from 'esbuild';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';
import {
    __databaseConnectionTestHooks,
    hasEpgStartSearchIndex,
    prepareSmallEpgStartSearchIndex,
} from '@iptvnator/shared/database';
import type {
    DbWorkerOperation,
    DbWorkerResponseMessage,
} from './database-worker.types';

describe('database worker in a packaged resource layout', () => {
    it.each([false, true])(
        'loads sources with SQLite available only in app.asar.unpacked (minify=%s)',
        async (minify) => {
            const directory = mkdtempSync(
                join(tmpdir(), 'iptvnator-packaged-db-')
            );
            let worker: Worker | undefined;
            try {
                const nativeModules = join(
                    directory,
                    'app.asar.unpacked',
                    'node_modules'
                );
                cpSync(
                    dirname(require.resolve('better-sqlite3/package.json')),
                    join(nativeModules, 'better-sqlite3'),
                    { recursive: true }
                );
                const bundle = join(
                    directory,
                    'dist',
                    'apps',
                    'electron-backend',
                    'workers',
                    'database.worker.js'
                );
                buildSync({
                    entryPoints: [
                        resolve(
                            'apps/electron-backend/src/app/workers/database.worker.ts'
                        ),
                    ],
                    outfile: bundle,
                    bundle: true,
                    platform: 'node',
                    target: 'node18',
                    format: 'cjs',
                    external: ['better-sqlite3'],
                    tsconfig: resolve('tsconfig.base.json'),
                    minify,
                });

                const dataRoot = join(directory, 'data');
                const profile = 'a'.repeat(64);
                const original = seedPlaylist(
                    join(dataRoot, 'databases'),
                    'original'
                );
                const serverProfile = seedPlaylist(
                    join(dataRoot, 'server-profiles', profile, 'databases'),
                    'server'
                );
                seedEpgArchive(serverProfile);
                const originalBytes = readFileSync(original);
                worker = new Worker(bundle, {
                    execArgv: [],
                    env: {
                        ...process.env,
                        NODE_PATH: '',
                        IPTVNATOR_E2E_DATA_DIR: dataRoot,
                        IPTVNATOR_SOURCE_PROFILE: profile,
                        IPTVNATOR_PERF_CAPTURE: '0',
                    },
                    workerData: { nativeModuleSearchPaths: [nativeModules] },
                });
                expect(await nextMessage(worker)).toEqual({ type: 'ready' });
                const metas = await request(
                    worker,
                    'DB_GET_APP_PLAYLIST_METAS'
                );
                expect(metas).toMatchObject({
                    success: true,
                    result: [{ _id: 'server' }],
                });
                const sources = await request(
                    worker,
                    'DB_GET_STANDALONE_SOURCES'
                );
                expect(sources).toMatchObject({
                    success: true,
                    result: [
                        { _id: 'original', favorites: ['saved-favorite'] },
                    ],
                });
                const searchPayload = { term: 'bulletin', limit: 1 };
                const fallback = await request(
                    worker,
                    'DB_SEARCH_EPG_PROGRAMS',
                    searchPayload
                );
                expect(fallback).toMatchObject({
                    success: true,
                    result: [
                        {
                            channel: 'synthetic.news',
                            title: 'Archived Bulletin',
                            start: '2026-06-21T09:45:00.000Z',
                            stop: '',
                            channelName: 'First Guide News',
                            desc: 'Legacy listing',
                        },
                    ],
                });

                expect(
                    await request(worker, 'DB_SEARCH_EPG_PROGRAMS', {
                        term: 'Invalid Bulletin',
                        limit: 1,
                    })
                ).toMatchObject({ success: true, result: [] });
                // Allow the former delayed index build to run before checking
                // the profile through an independent read-write connection.
                await delay(1_250);
                const writer = new Database(serverProfile, { timeout: 0 });
                try {
                    const write = writer
                        .prepare(
                            "UPDATE playlists SET name = 'Renamed source' WHERE id = 'server'"
                        )
                        .run();
                    expect(write.changes).toBe(1);
                    expect(hasEpgStartSearchIndex(writer)).toBe(false);
                } finally {
                    writer.close();
                }
                expect(
                    await request(
                        worker,
                        'DB_SEARCH_EPG_PROGRAMS',
                        searchPayload
                    )
                ).toEqual(fallback);
                expect(readFileSync(original)).toEqual(originalBytes);
            } finally {
                await worker?.terminate();
                rmSync(directory, { recursive: true, force: true });
            }
        },
        30_000
    );
});

function seedPlaylist(directory: string, id: string): string {
    mkdirSync(directory, { recursive: true });
    const filename = join(directory, 'iptvnator.db');
    const sqlite = new Database(filename);
    try {
        const statement =
            __databaseConnectionTestHooks.createTableStatements.find((sql) =>
                sql.startsWith('CREATE TABLE IF NOT EXISTS playlists')
            );
        if (!statement) throw new Error('Missing playlists schema');
        sqlite.exec(statement);
        sqlite
            .prepare(
                'INSERT INTO playlists (id, name, type, favorites) VALUES (?, ?, ?, ?)'
            )
            .run(id, 'Saved source', 'm3u-url', '["saved-favorite"]');
    } finally {
        sqlite.close();
    }
    return filename;
}

function seedEpgArchive(filename: string): void {
    const sqlite = new Database(filename);
    try {
        __databaseConnectionTestHooks.createTables(sqlite);
        sqlite.exec(`
            INSERT INTO epg_channels (id, display_name, source_url)
            VALUES ('synthetic.news', 'Second Guide News', 'https://second.example/guide.xml');
            INSERT INTO epg_channel_sources (channel_id, display_name, source_url)
            VALUES ('synthetic.news', 'First Guide News', 'https://first.example/guide.xml');
            INSERT INTO epg_programs (channel_id, start, stop, title, description, source_url)
            VALUES
                ('synthetic.news', '2026-06-21T10:00:00Z', '2026-06-21T10:30:00Z',
                 'Live Bulletin', 'Timed listing', 'https://second.example/guide.xml'),
                ('synthetic.news', '2026-06-21 11:45:00 GMT+0200', '',
                 'Archived Bulletin', 'Legacy listing', 'https://first.example/guide.xml'),
                ('synthetic.news', '20260619240100 +0000', '',
                 'Invalid Bulletin', 'Invalid listing', 'https://first.example/guide.xml');
            WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i + 1 FROM n WHERE i < 10_001)
            INSERT INTO epg_programs (channel_id, start, stop, title)
            SELECT 'synthetic.news', '20260621110000 EST', '', 'Other programme' FROM n;
        `);
        prepareSmallEpgStartSearchIndex(sqlite);
        expect(hasEpgStartSearchIndex(sqlite)).toBe(false);
    } finally {
        sqlite.close();
    }
}

async function nextMessage(worker: Worker): Promise<unknown> {
    const [message] = await once(worker, 'message', {
        signal: AbortSignal.timeout(15_000),
    });
    return message;
}

async function request(
    worker: Worker,
    operation: DbWorkerOperation,
    payload = {}
): Promise<DbWorkerResponseMessage> {
    const response = nextMessage(worker);
    worker.postMessage({
        type: 'request',
        requestId: operation,
        operation,
        payload,
    });
    return (await response) as DbWorkerResponseMessage;
}
