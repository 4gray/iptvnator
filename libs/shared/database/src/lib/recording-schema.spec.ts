import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getTableColumns } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import {
    RECORDINGS_INDEX_STATEMENTS,
    RECORDINGS_TABLE_SQL,
    ensureRecordingsDvrSchema,
} from './recording-schema';
import { recordings } from './schema';

function runInElectron<T>(script: string, extraEnv?: Record<string, string>): T {
    const electronPath = createRequire(__filename)('electron') as string;
    const output = execFileSync(
        electronPath,
        ['--import', 'tsx', '--eval', script],
        {
            cwd: process.cwd(),
            encoding: 'utf8',
            timeout: 30_000,
            env: {
                ...process.env,
                ELECTRON_RUN_AS_NODE: '1',
                TSX_TSCONFIG_PATH: resolve(process.cwd(), 'tsconfig.base.json'),
                ...extraEnv,
            },
        }
    );
    return JSON.parse(output) as T;
}

describe('recordings DVR schema and migration', () => {
    it('matches Drizzle schema columns and indexes 1:1 with RECORDINGS_TABLE_SQL and RECORDINGS_INDEX_STATEMENTS', () => {
        const columns = getTableColumns(recordings);
        const config = getTableConfig(recordings);
        const expectedColumnNames = Object.values(columns).map((col) => col.name);

        for (const colName of expectedColumnNames) {
            expect(RECORDINGS_TABLE_SQL).toContain(colName);
        }

        expect(config.indexes.map((idx) => idx.config.name)).toEqual([
            'recordings_status_idx',
            'recordings_file_path_idx',
            'recordings_playlist_idx',
            'recordings_scheduled_start_idx',
        ]);

        for (const idx of config.indexes) {
            expect(
                RECORDINGS_INDEX_STATEMENTS.some((stmt) =>
                    stmt.includes(idx.config.name)
                )
            ).toBe(true);
        }
    });

    it('returns immediately when recordings table does not exist', () => {
        const exec = jest.fn();
        const prepare = jest.fn(() => ({ get: () => undefined }));
        const transaction = jest.fn((cb: () => void) => cb);

        ensureRecordingsDvrSchema({
            exec,
            prepare,
            transaction,
        } as unknown as Parameters<typeof ensureRecordingsDvrSchema>[0]);

        expect(exec).not.toHaveBeenCalled();
        expect(transaction).not.toHaveBeenCalled();
    });

    it('upgrades pre-DVR 0.24.0 recordings losslessly, enforces CHECK constraints, and executes one statement per exec', () => {
        const moduleUrl = pathToFileURL(
            resolve(__dirname, 'recording-schema.ts')
        ).href;
        const v24Fixture = readFileSync(
            resolve(__dirname, 'testing/fixtures/v0.24.0-schema.sql'),
            'utf8'
        );
        const preDvrRecordingsSql = v24Fixture
            .split(/\r?\n/)
            .filter((line) => line.includes('recordings'))
            .join('\n');

        const result = runInElectron<{
            multiStatementExecs: string[];
            preservedRows: Array<Record<string, unknown>>;
            indexNames: string[];
            invalidStatusRejected: boolean;
            invalidKindRejected: boolean;
            scheduledRow: Record<string, unknown>;
            manualRow: Record<string, unknown>;
            countAfterIdempotentRerun: number;
        }>(`
            const { default: Database } = await import('better-sqlite3');
            const { ensureRecordingsDvrSchema } = await import(${JSON.stringify(moduleUrl)});

            const db = new Database(':memory:');
            db.exec(${JSON.stringify(preDvrRecordingsSql)});

            db.prepare(\`
                INSERT INTO recordings (
                    id, session_id, owner_pid, status, file_path, file_size_bytes,
                    channel_name, channel_logo_url, playlist_id, playlist_name,
                    source_type, epg_channel_id, program_title, program_description,
                    program_start, program_stop, programs_json, error_message,
                    started_at, ended_at, created_at, updated_at
                ) VALUES (
                    7, 'mpv-sess-7', 1234, 'completed', '/synthetic/recordings/news-hd.ts', 987654,
                    'Synthetic News HD', 'https://logo.invalid/news.png', 'pl-1', 'Synthetic M3U',
                    'm3u', 'news.hd', 'Evening Bulletin', 'Top stories',
                    '2026-06-21T18:00:00Z', '2026-06-21T18:30:00Z', '[{"title":"Evening Bulletin"}]', NULL,
                    '2026-06-21T18:00:05Z', '2026-06-21T18:30:02Z', '2026-06-21 18:00:05', '2026-06-21 18:30:02'
                ), (
                    11, 'mpv-sess-11', 2345, 'interrupted', '/synthetic/recordings/sports.ts', 12345,
                    'Synthetic Sports', NULL, 'pl-2', 'Synthetic Xtream',
                    'xtream', 'sports.1', NULL, NULL,
                    NULL, NULL, NULL, 'Process exited unexpectedly',
                    '2026-06-21T19:00:00Z', '2026-06-21T19:02:00Z', '2026-06-21 19:00:00', '2026-06-21 19:02:00'
                )
            \`).run();

            const multiStatementExecs = [];
            const origExec = db.exec.bind(db);
            db.exec = (sql) => {
                try {
                    db.prepare(sql);
                } catch (err) {
                    if (err instanceof RangeError) {
                        multiStatementExecs.push(sql);
                    }
                }
                return origExec(sql);
            };

            ensureRecordingsDvrSchema(db);
            ensureRecordingsDvrSchema(db);

            const preservedRows = db.prepare('SELECT * FROM recordings ORDER BY id').all();
            const indexNames = db.pragma('index_list(recordings)').map((i) => i.name).sort();

            let invalidStatusRejected = false;
            try {
                db.prepare(\`
                    INSERT INTO recordings (status, recorder_kind, file_path, channel_name, started_at)
                    VALUES ('invalid-status', 'dvr-manual', '/synthetic/x.ts', 'Ch', '2026-06-21T20:00:00Z')
                \`).run();
            } catch {
                invalidStatusRejected = true;
            }

            let invalidKindRejected = false;
            try {
                db.prepare(\`
                    INSERT INTO recordings (status, recorder_kind, file_path, channel_name, started_at)
                    VALUES ('scheduled', 'ffmpeg', '/synthetic/x.ts', 'Ch', '2026-06-21T20:00:00Z')
                \`).run();
            } catch {
                invalidKindRejected = true;
            }

            db.prepare(\`
                INSERT INTO recordings (
                    id, status, recorder_kind, file_path, channel_name, playlist_id,
                    source_type, stream_url, request_headers, dvr_source_json,
                    scheduled_start, scheduled_stop, recording_directory, source_item_key, started_at
                ) VALUES (
                    21, 'scheduled', 'dvr-scheduled', '', 'Synthetic Docs', 'pl-1',
                    'm3u', 'https://stream.invalid/live.m3u8', '{"User-Agent":"IPTVnator"}', '{"sourceType":"m3u"}',
                    '2026-06-21T21:00:00Z', '2026-06-21T22:00:00Z', '/synthetic/dvr', 'm3u:pl-1:docs', '2026-06-21T21:00:00Z'
                ), (
                    22, 'recording', 'dvr-manual', '/synthetic/dvr/manual.ts', 'Synthetic Film', 'pl-2',
                    'xtream', NULL, NULL, NULL,
                    NULL, NULL, '/synthetic/dvr', 'xtream:pl-2:44', '2026-06-21T20:30:00Z'
                )
            \`).run();

            ensureRecordingsDvrSchema(db);

            const scheduledRow = db.prepare('SELECT * FROM recordings WHERE id = 21').get();
            const manualRow = db.prepare('SELECT * FROM recordings WHERE id = 22').get();
            const countAfterIdempotentRerun = db.prepare('SELECT count(*) AS n FROM recordings').get().n;

            process.stdout.write(JSON.stringify({
                multiStatementExecs,
                preservedRows,
                indexNames,
                invalidStatusRejected,
                invalidKindRejected,
                scheduledRow,
                manualRow,
                countAfterIdempotentRerun,
            }));
        `);

        expect(result.multiStatementExecs).toEqual([]);
        expect(result.invalidStatusRejected).toBe(true);
        expect(result.invalidKindRejected).toBe(true);
        expect(result.indexNames).toEqual([
            'recordings_file_path_idx',
            'recordings_playlist_idx',
            'recordings_scheduled_start_idx',
            'recordings_status_idx',
        ]);
        expect(result.preservedRows).toEqual([
            {
                id: 7,
                session_id: 'mpv-sess-7',
                owner_pid: 1234,
                status: 'completed',
                recorder_kind: 'mpv',
                file_path: '/synthetic/recordings/news-hd.ts',
                file_size_bytes: 987654,
                channel_name: 'Synthetic News HD',
                channel_logo_url: 'https://logo.invalid/news.png',
                playlist_id: 'pl-1',
                playlist_name: 'Synthetic M3U',
                source_type: 'm3u',
                epg_channel_id: 'news.hd',
                program_title: 'Evening Bulletin',
                program_description: 'Top stories',
                program_start: '2026-06-21T18:00:00Z',
                program_stop: '2026-06-21T18:30:00Z',
                programs_json: '[{"title":"Evening Bulletin"}]',
                error_message: null,
                started_at: '2026-06-21T18:00:05Z',
                ended_at: '2026-06-21T18:30:02Z',
                stream_url: null,
                request_headers: null,
                dvr_source_json: null,
                scheduled_start: null,
                scheduled_stop: null,
                recording_directory: null,
                source_item_key: null,
                created_at: '2026-06-21 18:00:05',
                updated_at: '2026-06-21 18:30:02',
            },
            {
                id: 11,
                session_id: 'mpv-sess-11',
                owner_pid: 2345,
                status: 'interrupted',
                recorder_kind: 'mpv',
                file_path: '/synthetic/recordings/sports.ts',
                file_size_bytes: 12345,
                channel_name: 'Synthetic Sports',
                channel_logo_url: null,
                playlist_id: 'pl-2',
                playlist_name: 'Synthetic Xtream',
                source_type: 'xtream',
                epg_channel_id: 'sports.1',
                program_title: null,
                program_description: null,
                program_start: null,
                program_stop: null,
                programs_json: null,
                error_message: 'Process exited unexpectedly',
                started_at: '2026-06-21T19:00:00Z',
                ended_at: '2026-06-21T19:02:00Z',
                stream_url: null,
                request_headers: null,
                dvr_source_json: null,
                scheduled_start: null,
                scheduled_stop: null,
                recording_directory: null,
                source_item_key: null,
                created_at: '2026-06-21 19:00:00',
                updated_at: '2026-06-21 19:02:00',
            },
        ]);
        expect(result.scheduledRow).toMatchObject({
            id: 21,
            status: 'scheduled',
            recorder_kind: 'dvr-scheduled',
            stream_url: 'https://stream.invalid/live.m3u8',
            scheduled_start: '2026-06-21T21:00:00Z',
            scheduled_stop: '2026-06-21T22:00:00Z',
            source_item_key: 'm3u:pl-1:docs',
        });
        expect(result.manualRow).toMatchObject({
            id: 22,
            status: 'recording',
            recorder_kind: 'dvr-manual',
            stream_url: null,
            source_item_key: 'xtream:pl-2:44',
        });
        expect(result.countAfterIdempotentRerun).toBe(4);
    });

    it('is idempotent across repeated initDatabase() runs on a v0.24.0 database with mpv recordings', () => {
        const dataDir = mkdtempSync(join(tmpdir(), 'iptvnator-rec-dvr-'));
        const connectionUrl = pathToFileURL(
            resolve(__dirname, 'connection.ts')
        ).href;
        const fixturePath = resolve(
            __dirname,
            'testing/fixtures/v0.24.0-schema.sql'
        );

        try {
            const result = runInElectron<{
                rowAfterFirstInit: Record<string, unknown>;
                rowAfterSecondInit: Record<string, unknown>;
                sameSchema: boolean;
                hasScheduledIndex: boolean;
                warnings: unknown[][];
            }>(
                `
                const { readFileSync } = await import('node:fs');
                const { default: Database } = await import('better-sqlite3');
                const { initDatabase, closeDatabase, getDatabasePath } = await import(${JSON.stringify(connectionUrl)});

                const warnings = [];
                console.log = () => undefined;
                console.warn = (...args) => warnings.push(args);

                const dbPath = getDatabasePath();
                const legacy = new Database(dbPath);
                legacy.exec(readFileSync(${JSON.stringify(fixturePath)}, 'utf8'));
                legacy.prepare(\`
                    INSERT INTO recordings (
                        id, session_id, status, file_path, file_size_bytes,
                        channel_name, playlist_id, source_type, started_at, ended_at
                    ) VALUES (
                        5, 'mpv-legacy-5', 'completed', '/synthetic/legacy.ts', 5000,
                        'Legacy Channel', 'pl-legacy', 'm3u', '2026-06-20T10:00:00Z', '2026-06-20T10:15:00Z'
                    )
                \`).run();
                legacy.close();

                await initDatabase();
                closeDatabase();
                const firstCheck = new Database(dbPath);
                const rowAfterFirstInit = firstCheck.prepare('SELECT * FROM recordings WHERE id = 5').get();
                const firstSchema = firstCheck.prepare(
                    "SELECT type, name, sql FROM sqlite_master WHERE name NOT GLOB 'sqlite_*' ORDER BY type, name"
                ).all();
                firstCheck.close();

                await initDatabase();
                closeDatabase();
                const secondCheck = new Database(dbPath);
                const rowAfterSecondInit = secondCheck.prepare('SELECT * FROM recordings WHERE id = 5').get();
                const secondSchema = secondCheck.prepare(
                    "SELECT type, name, sql FROM sqlite_master WHERE name NOT GLOB 'sqlite_*' ORDER BY type, name"
                ).all();
                const hasScheduledIndex = secondCheck.pragma('index_list(recordings)').some(
                    (idx) => idx.name === 'recordings_scheduled_start_idx'
                );
                secondCheck.close();

                process.stdout.write(JSON.stringify({
                    rowAfterFirstInit,
                    rowAfterSecondInit,
                    sameSchema: JSON.stringify(firstSchema) === JSON.stringify(secondSchema),
                    hasScheduledIndex,
                    warnings,
                }));
            `,
                { IPTVNATOR_E2E_DATA_DIR: dataDir }
            );

            expect(result.warnings).toEqual([]);
            expect(result.sameSchema).toBe(true);
            expect(result.hasScheduledIndex).toBe(true);
            expect(result.rowAfterFirstInit).toMatchObject({
                id: 5,
                session_id: 'mpv-legacy-5',
                status: 'completed',
                recorder_kind: 'mpv',
                file_path: '/synthetic/legacy.ts',
                file_size_bytes: 5000,
                channel_name: 'Legacy Channel',
            });
            expect(result.rowAfterSecondInit).toEqual(result.rowAfterFirstInit);
        } finally {
            rmSync(dataDir, { recursive: true, force: true });
        }
    }, 35_000);
});
