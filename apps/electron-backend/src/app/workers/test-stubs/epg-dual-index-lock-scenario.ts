import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import { getIptvnatorDatabasePath } from '@iptvnator/shared/database/path-utils';
import { EpgImportCancelledError } from '@iptvnator/shared/epg-store';
import { EpgDatabase } from '../epg-database';

export interface EpgDualIndexLockResult {
    openMs: number;
    rowsAfterOpen: number;
    rollbackPreservedLegacy?: boolean;
    sourceIndexPresentAfterCommit: boolean;
    legacyIndexPresentAfterCommit: boolean;
    retainedStop: boolean;
    rows: Array<{ source_url: string; description: string }>;
}

/**
 * Verifies against a real SQLite database (running inside Electron's ABI via
 * `ELECTRON_RUN_AS_NODE=1`) that opening a legacy cache leaves duplicates
 * untouched even under a writer lock. Publication resolves uncovered ends
 * before migrating the index and permits later multi-source imports.
 */
export function runEpgDualIndexLockScenario(
    withV2 = true,
    holdWriterLock = true
): EpgDualIndexLockResult {
    const tempDir = fs.mkdtempSync(
        path.join(os.tmpdir(), 'iptvnator-epg-dual-index-')
    );
    const originalDataDir = process.env['IPTVNATOR_E2E_DATA_DIR'];
    process.env['IPTVNATOR_E2E_DATA_DIR'] = tempDir;

    const dbPath = getIptvnatorDatabasePath();
    const seedDb = new BetterSqlite3(dbPath);
    const lockDb = new BetterSqlite3(dbPath);
    let epgDb: EpgDatabase | undefined;
    let epgDbB: EpgDatabase | undefined;

    try {
        seedDb.pragma('journal_mode = WAL');
        seedDb.exec(`
            CREATE TABLE epg_channels (
                id TEXT PRIMARY KEY,
                display_name TEXT NOT NULL,
                icon_url TEXT,
                url TEXT,
                source_url TEXT,
                updated_at TEXT
            );
            CREATE TABLE epg_channel_sources (
                channel_id TEXT NOT NULL,
                display_name TEXT NOT NULL,
                icon_url TEXT,
                url TEXT,
                source_url TEXT NOT NULL,
                updated_at TEXT,
                write_order INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (channel_id, source_url)
            );
            CREATE TABLE epg_channel_names (
                channel_id TEXT NOT NULL,
                source_url TEXT NOT NULL,
                display_name TEXT NOT NULL,
                PRIMARY KEY (channel_id, source_url, display_name),
                FOREIGN KEY (channel_id, source_url)
                    REFERENCES epg_channel_sources(channel_id, source_url)
                    ON DELETE CASCADE
            );
            CREATE TABLE epg_programs (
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
                source_url TEXT
            );
            CREATE UNIQUE INDEX idx_epg_programs_dedup
                ON epg_programs(channel_id, start, title);
            CREATE UNIQUE INDEX idx_epg_programs_dedup_v2
                ON epg_programs(channel_id, start, title, source_url);
        `);

        const twoDaysAgo = new Date(
            Date.now() - 2 * 24 * 60 * 60 * 1000
        ).toISOString();
        const twoDaysAgoStop = new Date(
            Date.now() - 2 * 24 * 60 * 60 * 1000 + 30 * 60 * 1000
        ).toISOString();
        const replacementStart = new Date(
            Date.parse(twoDaysAgoStop) + 60_000
        ).toISOString();
        const replacementStop = new Date(
            Date.parse(twoDaysAgoStop) + 3_600_000
        ).toISOString();
        const sourceA = 'https://source-a.example/epg.xml';
        const sourceB = 'https://source-b.example/epg.xml';

        seedDb
            .prepare(
                `INSERT INTO epg_channels (id, display_name, source_url)
                 VALUES (?, ?, ?)`
            )
            .run('ch-1', 'Channel 1', sourceA);
        seedDb
            .prepare(
                `INSERT INTO epg_channel_sources
                    (channel_id, display_name, source_url, write_order)
                 VALUES (?, ?, ?, 1)`
            )
            .run('ch-1', 'Channel 1', sourceA);
        const insertProgramme = seedDb.prepare(
            `INSERT INTO epg_programs
                    (channel_id, start, stop, title, description, source_url)
                 VALUES (?, ?, ?, ?, ?, ?)`
        );
        if (!withV2) {
            seedDb.exec(`
                DROP INDEX idx_epg_programs_dedup_v2;
                DROP INDEX idx_epg_programs_dedup;
            `);
            insertProgramme.run(
                'ch-1',
                twoDaysAgo,
                replacementStop,
                'Archive Show',
                'Old desc',
                sourceA
            );
            insertProgramme.run(
                'ch-1',
                twoDaysAgo,
                '',
                'Archive Show',
                'Old desc',
                sourceA
            );
        }
        insertProgramme.run(
            'ch-1',
            twoDaysAgo,
            twoDaysAgoStop,
            'Archive Show',
            'Old desc',
            sourceA
        );

        // Hold the single SQLite writer lock during EpgDatabase construction:
        // open must not block on busy_timeout waiting to drop the legacy index.
        if (holdWriterLock) lockDb.exec('BEGIN IMMEDIATE');
        const openStarted = performance.now();
        epgDb = new EpgDatabase(BetterSqlite3);
        const openMs = performance.now() - openStarted;
        const rowsAfterOpen = seedDb
            .prepare('SELECT COUNT(*) FROM epg_programs')
            .pluck()
            .get() as number;

        // Release the writer lock before commit.
        if (holdWriterLock) lockDb.exec('COMMIT');

        const stagedA = epgDb.createImport(sourceA);
        stagedA.insertChannels([
            {
                id: 'ch-1',
                displayName: [{ lang: '', value: 'Channel 1' }],
                icon: [],
                url: [],
            },
        ]);
        const archive = {
            channel: 'ch-1',
            start: twoDaysAgo,
            stop: withV2 ? twoDaysAgoStop : '',
            title: [{ lang: '', value: 'Archive Show' }],
            desc: [{ lang: '', value: 'Updated desc' }],
            category: [],
            date: '',
            icon: [],
            rating: [],
            episodeNum: [],
        };
        stagedA.insertPrograms([
            archive,
            ...(!withV2
                ? [
                      {
                          ...archive,
                          start: replacementStart,
                          stop: replacementStop,
                          title: [{ lang: '', value: 'New Programme' }],
                      },
                  ]
                : []),
        ]);
        const sourceIndex = seedDb.prepare(
            "SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_epg_programs_dedup_v2'"
        );
        let rollbackPreservedLegacy: boolean | undefined;
        if (!withV2 && !holdWriterLock) {
            const programmes = seedDb.prepare(
                'SELECT * FROM epg_programs ORDER BY id'
            );
            const before = JSON.stringify(programmes.all());
            try {
                stagedA.commit(undefined, { onBeforeCommit: () => false });
            } catch (error) {
                if (!(error instanceof EpgImportCancelledError)) throw error;
            }
            rollbackPreservedLegacy =
                !sourceIndex.get() &&
                JSON.stringify(programmes.all()) === before;
        }
        stagedA.commit();

        const legacyAfterCommit = seedDb
            .prepare(
                `SELECT 1 FROM sqlite_master
                 WHERE type = 'index' AND name = 'idx_epg_programs_dedup'`
            )
            .get();

        // A second source with the same (channel_id, start, title) now also
        // commits without hitting the removed source-blind index.
        epgDbB = new EpgDatabase(BetterSqlite3);
        const stagedB = epgDbB.createImport(sourceB);
        stagedB.insertChannels([
            {
                id: 'ch-1',
                displayName: [{ lang: '', value: 'Channel 1' }],
                icon: [],
                url: [],
            },
        ]);
        stagedB.insertPrograms([
            {
                channel: 'ch-1',
                start: twoDaysAgo,
                stop: twoDaysAgoStop,
                title: [{ lang: '', value: 'Archive Show' }],
                desc: [{ lang: '', value: 'Source B desc' }],
                category: [],
                date: '',
                icon: [],
                rating: [],
                episodeNum: [],
            },
        ]);
        stagedB.commit();

        const rows = seedDb
            .prepare(
                `SELECT source_url, description FROM epg_programs
                 WHERE channel_id = 'ch-1' AND title = 'Archive Show' ORDER BY source_url`
            )
            .all() as Array<{ source_url: string; description: string }>;

        return {
            openMs,
            rowsAfterOpen,
            rollbackPreservedLegacy,
            sourceIndexPresentAfterCommit: Boolean(sourceIndex.get()),
            legacyIndexPresentAfterCommit: Boolean(legacyAfterCommit),
            retainedStop: Boolean(
                seedDb
                    .prepare(
                        'SELECT 1 FROM epg_programs WHERE source_url = ? AND stop = ?'
                    )
                    .get(sourceA, twoDaysAgoStop)
            ),
            rows,
        };
    } finally {
        epgDbB?.close();
        epgDb?.close();
        if (lockDb.inTransaction) {
            lockDb.exec('ROLLBACK');
        }
        lockDb.close();
        seedDb.close();
        if (originalDataDir === undefined) {
            delete process.env['IPTVNATOR_E2E_DATA_DIR'];
        } else {
            process.env['IPTVNATOR_E2E_DATA_DIR'] = originalDataDir;
        }
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
}
