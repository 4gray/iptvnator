import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Exercise worker SQL with Electron's native SQLite binding, including upgrades. */
function runDatabaseScenario(scenario: string): unknown {
    const moduleUrl = pathToFileURL(resolve(__dirname, 'epg-database.ts')).href;
    const connectionUrl = pathToFileURL(
        resolve(process.cwd(), 'libs/shared/database/src/lib/connection.ts')
    ).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { EpgDatabase, EpgDatabaseSourceClearOperation, EpgDatabaseClearOperation }
            = await import(${JSON.stringify(moduleUrl)});
        const { __databaseConnectionTestHooks } = await import(${JSON.stringify(connectionUrl)});
        const sqlite = new Database(':memory:');
        const statements = __databaseConnectionTestHooks.createTableStatements
            .filter(sql => /(?:TABLE|INDEX|TRIGGER) IF NOT EXISTS (?:idx_)?epg_/.test(sql));
        for (const sql of statements) sqlite.exec(sql);
        class SharedDatabase { constructor() { return sqlite; } }
        const worker = new EpgDatabase(SharedDatabase);
        const clear = new EpgDatabaseSourceClearOperation(SharedDatabase);
        const importSource = (source, programs = true, clearFirst = false) => {
            worker.insertChannels([{
                id: 'shared', displayName: [{ value: source + ' News' }],
                icon: [{ src: source + '.png' }], url: [source + '.website']
            }], source, clearFirst);
            if (programs) worker.insertPrograms([{
                channel: 'shared', start: '2099-01-01T00:00:00Z',
                stop: '2099-01-01T01:00:00Z', title: [{value: source}]
            }], source);
        };
        const channel = () => sqlite.prepare('SELECT * FROM epg_channels WHERE id = ?').get('shared');
        ${scenario}
        sqlite.close();
    `;
    return JSON.parse(
        execFileSync(
            createRequire(__filename)('electron'),
            ['--import', 'tsx', '--eval', script],
            {
                cwd: process.cwd(),
                encoding: 'utf8',
                env: {
                    ...process.env,
                    ELECTRON_RUN_AS_NODE: '1',
                    TSX_TSCONFIG_PATH: resolve(
                        process.cwd(),
                        'tsconfig.base.json'
                    ),
                },
            }
        )
    );
}

describe('source-owned XMLTV channel metadata', () => {
    it.each(['A', 'B'])(
        'restores the survivor when removing %s, then removes the final owner',
        (removed) => {
            const survivor = removed === 'A' ? 'B' : 'A';
            const result = runDatabaseScenario(`
            importSource('A'); importSource('B');
            clear.run('${removed}');
            clear.run('${removed}');
            const surviving = channel();
            const programs = sqlite.prepare('SELECT source_url FROM epg_programs').all();
            clear.run('${survivor}');
            process.stdout.write(JSON.stringify({ surviving, programs, remaining: channel() ?? null }));
        `);
            expect(result).toEqual({
                surviving: expect.objectContaining({
                    display_name: `${survivor} News`,
                    icon_url: `${survivor}.png`,
                    url: `${survivor}.website`,
                    source_url: survivor,
                }),
                programs: [{ source_url: survivor }],
                remaining: null,
            });
        }
    );

    it.each(['same tick', 'clock rollback'])(
        'restores the latest surviving write across %s and source upserts',
        (clockMode) => {
            expect(
                runDatabaseScenario(`
            let timestamp = '2026-09-06T10:00:00.000Z';
            sqlite.function('strftime', { varargs: true }, () => timestamp);
            importSource('A');
            if ('${clockMode}' === 'clock rollback') timestamp = '2026-09-06T09:00:00.000Z';
            importSource('Z');
            importSource('M');
            clear.run('M');
            const first = channel();
            importSource('A');
            importSource('M');
            clear.run('M');
            const updated = channel();
            importSource('Z', true, true);
            importSource('M');
            clear.run('M');
            process.stdout.write(JSON.stringify({first, updated, refreshed: channel()}));
        `)
            ).toEqual({
                first: expect.objectContaining({
                    display_name: 'Z News',
                    icon_url: 'Z.png',
                    url: 'Z.website',
                    source_url: 'Z',
                }),
                updated: expect.objectContaining({
                    display_name: 'A News',
                    icon_url: 'A.png',
                    url: 'A.website',
                    source_url: 'A',
                }),
                refreshed: expect.objectContaining({
                    display_name: 'Z News',
                    icon_url: 'Z.png',
                    url: 'Z.website',
                    source_url: 'Z',
                }),
            });
        }
    );

    it('retains metadata-only owners during another source refresh and removal', () => {
        expect(
            runDatabaseScenario(`
            importSource('A', false); importSource('B', false);
            worker.insertChannels([], 'A', true);
            clear.run('A');
            const surviving = channel();
            clear.run('B');
            process.stdout.write(JSON.stringify({surviving, remaining: channel() ?? null}));
        `)
        ).toEqual({
            surviving: expect.objectContaining({
                display_name: 'B News',
                source_url: 'B',
            }),
            remaining: null,
        });
    });

    it('upgrades an existing ledger without losing snapshots and orders subsequent imports', () => {
        expect(
            runDatabaseScenario(`
            importSource('A'); importSource('Z');
            sqlite.exec('ALTER TABLE epg_channel_sources DROP COLUMN write_order');
            const migration = __databaseConnectionTestHooks.columnMigrationStatements
                .find(sql => sql.startsWith('ALTER TABLE epg_channel_sources'));
            sqlite.exec(migration);
            const snapshots = sqlite.prepare('SELECT source_url, write_order FROM epg_channel_sources ORDER BY source_url').all();
            importSource('Z'); importSource('M');
            clear.run('M');
            process.stdout.write(JSON.stringify({ snapshots, surviving: channel() }));
        `)
        ).toEqual({
            snapshots: [
                { source_url: 'A', write_order: 0 },
                { source_url: 'Z', write_order: 0 },
            ],
            surviving: expect.objectContaining({
                display_name: 'Z News',
                source_url: 'Z',
            }),
        });
    });

    it('removes an orphan whose original owner disappeared during refresh', () => {
        expect(
            runDatabaseScenario(`
            importSource('A', false); importSource('B', false);
            worker.insertChannels([], 'A', true);
            clear.run('B');
            process.stdout.write(JSON.stringify(channel() ?? null));
        `)
        ).toBeNull();
    });

    it('restores metadata before a refresh removes the last writer provenance', () => {
        expect(
            runDatabaseScenario(`
            importSource('A'); importSource('B');
            worker.insertChannels([], 'B', true);
            clear.run('B');
            process.stdout.write(JSON.stringify(channel()));
        `)
        ).toEqual(
            expect.objectContaining({
                display_name: 'A News',
                icon_url: 'A.png',
                source_url: 'A',
            })
        );
    });

    it('keeps an archived channel name through repeated refreshes without marking it fresh', () => {
        expect(
            runDatabaseScenario(`
            importSource('A');
            worker.insertChannels([], 'A', true);
            worker.insertChannels([], 'A', true);
            process.stdout.write(JSON.stringify(channel()));
        `)
        ).toEqual(
            expect.objectContaining({
                display_name: 'A News',
                source_url: 'A',
                updated_at: null,
            })
        );
    });

    it('restores an omitted source name after the last active source is removed', () => {
        expect(
            runDatabaseScenario(`
            importSource('A');
            importSource('B');
            const refresh = worker.createImport('A');
            refresh.insertChannels([{ id: 'other', displayName: [{ value: 'Other Channel' }] }]);
            refresh.commit();
            const active = channel();
            const snapshot = sqlite.prepare(
                "SELECT display_name, updated_at FROM epg_channel_sources WHERE source_url = 'A' AND channel_id = 'shared'"
            ).get();
            clear.run('B');
            const restored = channel();
            sqlite.exec("UPDATE epg_programs SET start = '2000-01-01T00:00:00Z' WHERE source_url = 'A'");
            worker.insertChannels([], 'A', true);
            process.stdout.write(JSON.stringify({
                active, snapshot, restored, expired: channel() ?? null,
            }));
        `)
        ).toEqual({
            active: expect.objectContaining({
                display_name: 'B News',
                source_url: 'B',
            }),
            snapshot: { display_name: 'A News', updated_at: null },
            restored: expect.objectContaining({
                display_name: 'A News',
                source_url: 'A',
                updated_at: null,
            }),
            expired: null,
        });
    });

    it('neutralizes ambiguous legacy metadata while preserving surviving programmes', () => {
        expect(
            runDatabaseScenario(`
            importSource('A'); importSource('B');
            sqlite.exec('DROP TABLE IF EXISTS epg_channel_sources');
            for (const sql of statements) sqlite.exec(sql);
            clear.run('B');
            process.stdout.write(JSON.stringify(channel()));
        `)
        ).toEqual(
            expect.objectContaining({
                display_name: 'shared',
                icon_url: null,
                url: null,
                source_url: 'A',
                updated_at: null,
            })
        );
    });

    it('restores legacy channels whose last programme from the refreshed source expired', () => {
        const legacyRows = `
            UPDATE epg_channels SET display_name = 'Expired Archive',
                icon_url = 'https://guide.example.com/expired.png'
            WHERE id = 'shared';
            INSERT INTO epg_programs (channel_id, start, stop, title, source_url)
            VALUES ('shared', '2000-01-01T10:00:00Z', '2000-01-01T11:00:00Z',
                'Expired Programme', 'A');
        `;
        expect(
            runDatabaseScenario(`
            importSource('B');
            sqlite.exec(${JSON.stringify(legacyRows)});
            const refresh = worker.createImport('A');
            refresh.insertChannels([{ id: 'other' }]);
            refresh.commit();
            const programmes = sqlite.prepare(
                "SELECT source_url FROM epg_programs WHERE channel_id = 'shared'"
            ).pluck().all();
            process.stdout.write(JSON.stringify({ channel: channel(), programmes }));
        `)
        ).toEqual({
            channel: expect.objectContaining({
                display_name: 'B News',
                icon_url: 'B.png',
                source_url: 'B',
            }),
            programmes: ['B'],
        });
    });

    it('clears all metadata and permits a clean reimport', () => {
        expect(
            runDatabaseScenario(`
            importSource('A'); importSource('B');
            new EpgDatabaseClearOperation(SharedDatabase).run();
            const count = sqlite.prepare('SELECT count(*) AS count FROM epg_channel_sources').get().count;
            importSource('C');
            clear.run('C');
            process.stdout.write(JSON.stringify({ count, remaining: channel() ?? null }));
        `)
        ).toEqual({ count: 0, remaining: null });
    });
});
