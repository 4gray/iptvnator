import Database from 'better-sqlite3';
import { buildSync } from 'esbuild';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { runScenarioWorker } from './epg-scenario-worker';
import { gzipSync } from 'node:zlib';
import { getIptvnatorDatabasePath } from '@iptvnator/shared/database/path-utils';
import { __databaseConnectionTestHooks } from '@iptvnator/shared/database';
import { EpgDatabase } from '../epg-database';

export type EpgImportScenario =
    | 'valid'
    | 'start-only'
    | 'malformed'
    | 'truncated'
    | 'gzip-error'
    | 'gzip-corrupt'
    | 'write-error'
    | 'cancelled'
    | 'cancelled-publish'
    | 'retry'
    | 'empty'
    | 'aliases';

function gzipFixture(
    xml: string,
    scenario: EpgImportScenario,
    programmeCount: number
) {
    // zlib can reject the final chunk before emitting any of its bytes.
    // Keep a full programme batch ahead of the damaged trailer in the
    // multi-batch case, without changing the records or the DB snapshot.
    return gzipSync(
        scenario === 'gzip-corrupt' && programmeCount >= 1000
            ? xml + ' '.repeat(128 * 1024)
            : xml
    );
}

export async function runEpgImportScenario(
    scenario: EpgImportScenario,
    programmeCount = 1001
) {
    const directory = mkdtempSync(join(tmpdir(), 'iptvnator-epg-atomic-'));
    process.env.IPTVNATOR_E2E_DATA_DIR = directory;
    const localFile = join(directory, 'guide.xml');
    let source = localFile;
    let pausedFeed = '';
    const server =
        scenario === 'cancelled'
            ? createServer((_request, response) => {
                  response.writeHead(200, {
                      'Content-Type': 'application/xml',
                  });
                  response.write(pausedFeed);
                  // Keep the source open until the worker is terminated after progress.
              })
            : undefined;
    if (server) {
        await new Promise<void>((resolveListening) =>
            server.listen(0, '127.0.0.1', resolveListening)
        );
        const address = server.address();
        if (!address || typeof address === 'string')
            throw new Error('Missing test server address');
        source = `http://127.0.0.1:${address.port}/guide.xml`;
    }
    const sqlite = new Database(getIptvnatorDatabasePath());
    sqlite.pragma('journal_mode = WAL');
    const statements = __databaseConnectionTestHooks.createTableStatements;
    for (const sql of statements) {
        if (/(?:TABLE|INDEX|TRIGGER) IF NOT EXISTS (?:idx_)?epg_/.test(sql))
            sqlite.exec(sql);
    }
    class SharedDatabase {
        constructor() {
            return sqlite;
        }
    }
    const seed = new EpgDatabase(SharedDatabase as unknown as typeof Database);
    const channel = (...names: string[]) => ({
        id: 'shared',
        displayName: names.map((value) => ({ lang: '', value })),
        icon: [],
        url: [],
    });
    const programme = (title: string, start = '2099-01-01T00:00:00Z') => ({
        channel: 'shared',
        start,
        stop: new Date(Date.parse(start) + 3600000).toISOString(),
        title: [{ lang: '', value: title }],
        desc: [],
        category: [],
        date: '',
        episodeNum: [],
        icon: [],
        rating: [],
    });
    const previousDay = new Date();
    previousDay.setUTCDate(previousDay.getUTCDate() - 1);
    const expiredDay = new Date();
    expiredDay.setUTCDate(expiredDay.getUTCDate() - 8);
    seed.insertChannels(
        [channel('Previous source', 'Obsolete alias', 'Repeated alias', 'Repeated alias')],
        source
    );
    seed.insertPrograms(
        [
            programme('Previous programme'),
            programme('Previous archive', previousDay.toISOString()),
            programme('Expired archive', expiredDay.toISOString()),
        ],
        source
    );
    seed.insertChannels(
        [channel('Other source', 'Other-source alias')],
        'other-source'
    );
    if (scenario === 'start-only') {
        seed.insertPrograms(
            [
                programme('Listed Archive', expiredDay.toISOString()),
                {
                    ...programme('Obsolete Point', '2099-01-02T02:00:00Z'),
                    stop: '',
                },
                {
                    ...programme('Point in a Gap', '2099-01-03T02:00:00Z'),
                    stop: '',
                },
                {
                    ...programme('Conflicting Span', '2099-01-02T04:00:00Z'),
                    stop: '2099-01-02T06:00:00Z',
                },
                {
                    ...programme('Offsetless Archive'),
                    start: '2099-01-04T10:00:00',
                    stop: '2099-01-04T11:00:00',
                },
                {
                    ...programme('Compact Offset Archive'),
                    start: '2099-01-04T13:00:00+0100',
                    stop: '2099-01-04T14:00:00+0100',
                },
                {
                    ...programme('Compact Offset Archive'),
                    start: '2099-01-04T12:00:00.000Z',
                    stop: '2099-01-04T15:00:00.003Z',
                },
                {
                    ...programme('Uncovered Alternate'),
                    start: '2099-01-05T10:00:00Z',
                    stop: '2099-01-05T11:30:00Z',
                },
                {
                    ...programme('Uncovered Alternate'),
                    start: '2099-01-05T10:00:00.000Z',
                    stop: '2099-01-05T11:00:00.000Z',
                },
                {
                    ...programme('Malformed Cached End'),
                    start: '2099-01-04T16:00:00Z',
                    stop: 'invalid',
                },
                {
                    ...programme('Reversed End in a Gap'),
                    start: '2099-01-04T15:00:00Z',
                    stop: '2099-01-04T14:00:00Z',
                },
                {
                    ...programme('Point Just Before Window'),
                    start: '2099-01-04T15:00:00.0019Z',
                    stop: '',
                },
                {
                    ...programme('Point at Window End'),
                    start: '2099-01-04T17:00:00Z',
                    stop: '',
                },
            ],
            source
        );
    }
    seed.insertPrograms([programme('Other programme')], 'other-source');
    sqlite.exec(`
        UPDATE epg_channels SET updated_at = '2000-01-01T00:00:00Z';
        UPDATE epg_channel_sources SET updated_at = '2000-01-01T00:00:00Z';
        INSERT INTO epg_channel_mappings (channel_key, epg_channel_id) VALUES ('manual', 'shared');
    `);
    if (scenario === 'write-error' || scenario === 'retry')
        sqlite.exec(`CREATE TRIGGER fail_fixture BEFORE INSERT ON epg_programs
        WHEN NEW.title = 'New 1000' BEGIN SELECT RAISE(ABORT, 'fixture write failure'); END`);
    const snapshot = () => ({
        channels: sqlite
            .prepare('SELECT * FROM epg_channels ORDER BY id')
            .all(),
        provenance: sqlite
            .prepare(
                'SELECT * FROM epg_channel_sources ORDER BY channel_id, source_url'
            )
            .all(),
        aliases: sqlite
            .prepare(
                'SELECT channel_id, source_url, display_name FROM epg_channel_names ORDER BY channel_id, source_url, display_name'
            )
            .all(),
        programmes:
            programmeCount > 1001
                ? []
                : sqlite
                      .prepare('SELECT * FROM epg_programs ORDER BY id')
                      .all(),
        mappings: sqlite
            .prepare('SELECT * FROM epg_channel_mappings ORDER BY id')
            .all(),
    });
    const before = snapshot();
    const channels =
        scenario === 'aliases'
            ? '<channel id="shared"><display-name>Current primary</display-name><display-name>Current alias</display-name><display-name>Current alias</display-name><display-name>   </display-name></channel>'
            : Array.from(
                  { length: 100 },
                  (_, index) =>
                      `<channel id="${index === 0 ? 'shared' : `new-${index}`}"><display-name>Updated ${index}</display-name></channel>`
              ).join('');
    const programmes = Array.from({ length: programmeCount }, (_, index) => {
        const hours = programmeCount > 1001 ? index * 48 : 0;
        const timestamp = (offset: number) =>
            new Date(Date.UTC(2099, 0, 1, hours + offset))
                .toISOString()
                .slice(0, 19)
                .replace(/[-T:]/g, '') + ' +0000';
        return `<programme channel="shared" start="${timestamp(0)}" stop="${timestamp(1)}"><title>New ${index}</title></programme>`;
    }).join('');
    const ending =
        scenario === 'malformed'
            ? '<broken></tv>'
            : scenario === 'truncated' || scenario === 'cancelled'
              ? ''
              : '</tv>';
    const xml =
        scenario === 'empty'
            ? '<tv></tv>'
            : scenario === 'start-only'
              ? `<tv>${channels}
              <programme channel="shared" start="20990101000000 +0000"><title>Previous programme</title><desc>Updated Description</desc></programme>
              <programme channel="shared" start="209901020000 +0000" stop=" "><title>New Searchable</title></programme>
              <programme channel="shared" start="2099-01-02T02:00:00Z" stop="invalid"><title>Invalid Stop</title></programme>
              <programme channel="shared" start="2099-01-02T02:00:00Z" stop="2099-01-02T03:00:00Z"><title>Corrected Point</title></programme>
              <programme channel="shared" start="2099-01-02T04:00:00Z"><title>Conflicting Span</title></programme>
              <programme channel="shared" start="2099-01-02T04:30:00Z" stop="2099-01-02T06:00:00Z"><title>Timed Replacement</title></programme>
              <programme channel="shared" start="20990102044500 UTC"><title>Search Marker During Broadcast</title></programme>
              <programme channel="shared" start="2099-01-04 10:00:00 +00:00" stop="2099-01-04 11:00:00 +00:00"><title>Offsetless Archive</title></programme>
              <programme channel="shared" start="2099-01-04 10:00:00 +00:00"><title>Offsetless Archive</title><desc>Latest Description</desc></programme>
              <programme channel="shared" start="2099-01-04T12:00:00Z"><title>Compact Offset Archive</title><desc>Updated Legacy Description</desc></programme>
              <programme channel="shared" start="2099-01-05T10:00:00Z"><title>Uncovered Alternate</title></programme>
              <programme channel="shared" start="${expiredDay.toISOString()}"><title>Listed Archive</title></programme>
              <programme channel="shared" start="2099-01-04T16:00:00Z" stop="2099-01-04T17:00:00Z"><title>Replacement of Malformed End</title></programme>
              <programme channel="shared" start="2099-01-04T15:00:00.002Z" stop="2099-01-04T15:01:00Z"><title>After Fractional Point</title></programme>
              </tv>`
              : `<tv>${channels}${programmes}${ending}`;
    const gzip = gzipFixture(xml, scenario, programmeCount);
    if (scenario === 'gzip-corrupt') gzip[gzip.length - 8] ^= 0xff;
    pausedFeed = xml;
    writeFileSync(
        localFile,
        scenario === 'gzip-error'
            ? gzip.subarray(0, gzip.length - 8)
            : scenario === 'gzip-corrupt'
              ? gzip
              : xml
    );
    const bundle = join(directory, 'epg-parser.worker.cjs');
    buildSync({
        entryPoints: [
            resolve(
                'apps/electron-backend/src/app/workers/epg-parser.worker.ts'
            ),
        ],
        outfile: bundle,
        bundle: true,
        platform: 'node',
        format: 'cjs',
        external: ['better-sqlite3'],
        tsconfig: resolve('tsconfig.base.json'),
    });
    try {
        const workerResult = await runScenarioWorker(
            bundle,
            source,
            sqlite,
            scenario === 'cancelled'
                ? 'download'
                : scenario === 'cancelled-publish'
                  ? 'publish'
                  : undefined
        );
        const failedSnapshot = snapshot();
        let retryResult:
            Awaited<ReturnType<typeof runScenarioWorker>> | undefined;
        if (scenario === 'retry') {
            sqlite.exec('DROP TRIGGER fail_fixture');
            retryResult = await runScenarioWorker(
                bundle,
                source,
                sqlite,
                undefined
            );
        }
        if (scenario === 'start-only') {
            retryResult = await runScenarioWorker(
                bundle,
                source,
                sqlite,
                undefined
            );
        }
        const after = snapshot();
        const titles = sqlite
            .prepare(
                programmeCount > 1001
                    ? "SELECT title FROM epg_programs WHERE title IN ('Previous archive', 'Other programme') ORDER BY title"
                    : 'SELECT title FROM epg_programs ORDER BY title'
            )
            .all() as Array<{ title: string }>;
        const newTitles = sqlite
            .prepare(
                "SELECT COUNT(*) AS count FROM epg_programs WHERE title LIKE 'New %'"
            )
            .get();
        return {
            ...workerResult,
            failedSnapshot,
            retryResult,
            before,
            after,
            titles: titles.map((row) => row.title),
            newTitles,
            programmeCount: sqlite
                .prepare('SELECT COUNT(*) AS count FROM epg_programs')
                .get(),
        };
    } finally {
        sqlite.close();
        if (server) {
            server.closeAllConnections();
            await new Promise<void>((resolveClosed) =>
                server.close(() => resolveClosed())
            );
        }
        rmSync(directory, { recursive: true, force: true });
    }
}
