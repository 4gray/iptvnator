import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { __databaseConnectionTestHooks } from '@iptvnator/shared/database';
import { normalizeSportsGuideRequest } from './sports/guide-request';
import { useTeamDictionary } from './sports/match';
import { findSportsGuide } from './sports-guide.operations';

// Synthetic guide, playlists, teams and channels only.
const ALPHA = 'https://alpha.example/guide.xml';
const BETA = 'https://beta.example/guide.xml';
const DAY = Date.parse('2031-04-04T00:00:00Z');
const MINUTE = 60_000;
const iso = (minutes: number) => new Date(DAY + minutes * MINUTE).toISOString();

describe('findSportsGuide', () => {
    let sqlite: Database.Database;

    function channel(id: string, source: string, name: string, shift: number) {
        sqlite
            .prepare(
                'INSERT OR IGNORE INTO epg_channels (id, display_name, source_url) VALUES (?, ?, ?)'
            )
            .run(id, name, source);
        sqlite
            .prepare(
                'INSERT INTO epg_channel_sources (channel_id, source_url, display_name) VALUES (?, ?, ?)'
            )
            .run(id, source, name);
        // Different filler grids make the two schedules independent.
        for (let i = 0; i < 12; i++)
            programme(id, source, 30 * i + shift, 25, 'Filler ' + i);
    }

    function programme(
        id: string,
        source: string,
        start: number,
        length: number,
        title: string
    ) {
        sqlite
            .prepare(
                'INSERT INTO epg_programs (channel_id, source_url, start, stop, title) VALUES (?, ?, ?, ?, ?)'
            )
            .run(id, source, iso(start), iso(start + length), title);
    }

    const request = (extra: Record<string, unknown> = {}) => ({
        ...normalizeSportsGuideRequest({
            fromMs: DAY,
            toMs: DAY + 24 * 60 * MINUTE,
            nowMs: DAY + 610 * MINUTE,
            ...extra,
        }),
        parentalLockActive: false,
        ...('parentalLockActive' in extra
            ? { parentalLockActive: extra['parentalLockActive'] as boolean }
            : {}),
    });

    beforeEach(() => {
        sqlite = new Database(':memory:');
        __databaseConnectionTestHooks.createTables(sqlite);
        channel('arena.one', ALPHA, 'Arena One', 0);
        channel('tides.two', BETA, 'Tides Two', 7);
        programme(
            'arena.one',
            ALPHA,
            600,
            120,
            'Football: Port Vega vs Rif LIVE'
        );
        programme('tides.two', BETA, 605, 115, 'Football. Rif — Port Vega');
        programme('arena.one', ALPHA, 900, 110, 'Football: Port Vega vs Rif');
        programme('arena.one', ALPHA, 1200, 100, 'Hockey: Willow vs Bay');
        sqlite.exec(`
            INSERT INTO playlists (id, name, type, payload) VALUES
            ('list-m3u', 'Home list', 'm3u-url', json('{"playlist":{"items":[
                {"id":"m3u-arena","name":"Arena 1 HD","url":"https://stream.example/private/1","tvg":{"id":"arena.one"},"group":{"title":"Sport"}},
                {"id":"m3u-tides","name":"Tides Two","url":"https://stream.example/private/2","tvg":{"id":""},"group":{"title":"Sport"}}
            ]}}'));
            INSERT INTO playlists (id, name, type, serverUrl, username, password) VALUES
            ('list-xtream', 'Portal list', 'xtream', 'https://portal.example', 'private-user', 'private-pass');
            INSERT INTO categories (id, playlist_id, name, type, xtream_id, locked) VALUES
            (1, 'list-xtream', 'Sport', 'live', 1, 0), (2, 'list-xtream', 'Locked', 'live', 2, 1);
            INSERT INTO content (category_id, title, type, xtream_id, epg_channel_id) VALUES
            (1, 'Tides 2', 'live', 501, 'tides.two'), (2, 'Arena adults', 'live', 502, 'arena.one');
        `);
    });

    afterEach(() => sqlite.close());

    it('folds simultaneous shows and a later replay into one match with playable options', () => {
        const guide = findSportsGuide(sqlite, request());

        expect(guide.rows).toBe(28);
        expect(guide.guideSources).toBe(2);
        expect(guide.selection).toBe('confirmed');
        expect(guide.matches).toHaveLength(1);
        // Under the cap the screen counts its own menus.
        expect(guide.facets).toBeUndefined();
        // A filtered answer still names the whole day's sports.
        const other = findSportsGuide(sqlite, request({ sport: 'hockey' }));
        expect(other.matches).toHaveLength(0);
        expect(other.facets?.sports).toEqual([{ sport: 'soccer', count: 1 }]);
        // The switch is counted without itself: one live game, no replays.
        const replays = findSportsGuide(sqlite, request({ air: 'replay' }));
        expect(replays.matches).toHaveLength(0);
        expect(replays.facets?.air).toEqual({ all: 1, live: 1, replay: 0 });
        expect(
            findSportsGuide(sqlite, request({ air: 'live' })).matches
        ).toHaveLength(1);
        const [match] = guide.matches;
        expect(match.title).toBe('Port Vega — Rif');
        expect(match.sport).toBe('soccer');
        expect(match.watch).toBe('live');
        expect(match.state).toBe('live');
        expect(match.showings).toHaveLength(2);
        expect(match.showings[0].shows.map((s) => s.channel)).toEqual([
            'Arena One',
            'Tides Two',
        ]);
        expect(match.showings[0].shows[1].evidence).toMatchObject({
            state: 'likelyLive',
            reason: 'parallel',
        });
        expect(match.showings[1].state).toBe('likelyReplay');
        const [row, col] = match.best ?? [-1, -1];
        expect(match.showings[row].shows[col].options).toEqual(
            expect.arrayContaining([
                {
                    playlistId: 'list-m3u',
                    name: 'Arena 1 HD',
                    via: 'id',
                    itemId: 'm3u-arena',
                },
                // Unlocked for this request, so the locked category counts.
                {
                    playlistId: 'list-xtream',
                    name: 'Arena adults',
                    via: 'id',
                    itemId: '502',
                },
            ])
        );
        expect(guide.playlists).toEqual([
            expect.objectContaining({ id: 'list-m3u', type: 'm3u', exact: 1 }),
            expect.objectContaining({ id: 'list-xtream', type: 'xtream' }),
        ]);
    });

    it('carries the start of a programme description as display text', () => {
        sqlite
            .prepare(
                "UPDATE epg_programs SET description = ? WHERE title = 'Football. Rif — Port Vega'"
            )
            .run(
                'Matchday 17. Commentary in English. See https://stream.example/private/1 ' +
                    'x'.repeat(900)
            );
        const [match] = findSportsGuide(sqlite, request()).matches;
        const [arena, tides] = match.showings[0].shows;
        // Nothing to show for a programme without a description.
        expect(arena.description).toBeUndefined();
        expect(tides.description).toContain('Matchday 17. Commentary');
        expect(tides.description).not.toContain('stream.example');
        expect(tides.description?.length).toBeLessThanOrEqual(600);
        // The longer cut is display text only: the verdicts do not move.
        expect(tides.evidence).toMatchObject({
            state: 'likelyLive',
            reason: 'parallel',
        });
    });

    describe('with a team dictionary', () => {
        beforeEach(() => {
            useTeamDictionary({
                source: 'test',
                built: '2031-04-01',
                leagues: { L1: { en: 'Harbour League', ru: 'Портовая лига' } },
                teams: [
                    [
                        'Q1',
                        'soccer',
                        ['L1'],
                        { en: 'Port Vega', ru: 'Порт-Вега' },
                        [],
                        40,
                    ],
                    [
                        'Q2',
                        'soccer',
                        ['L1'],
                        { en: 'Rif United', ru: 'Риф Юнайтед' },
                        ['Rif', 'Риф'],
                        30,
                    ],
                ],
            });
            sqlite.exec(
                "DELETE FROM epg_programs WHERE title NOT LIKE 'Filler%'"
            );
            // One channel opens with its studio; the other two start the game.
            programme(
                'arena.one',
                ALPHA,
                570,
                150,
                'Football: Rif vs Port Vega'
            );
            programme('tides.two', BETA, 600, 120, 'Футбол. Порт-Вега — Риф');
            channel('delta.three', BETA, 'Delta Three', 13);
            programme('delta.three', BETA, 600, 120, 'Футбол. Порт-Вега — Риф');
        });
        afterEach(() => useTeamDictionary());

        it('joins two languages and a pre-game studio into one match at kick-off', () => {
            const guide = findSportsGuide(sqlite, request({ locale: 'ru' }));

            expect(guide.matches).toHaveLength(1);
            const [match] = guide.matches;
            // The Cyrillic listing names the game for a Cyrillic app language.
            expect(match.title).toBe('Порт-Вега — Риф');
            expect(match.known).toBe(true);
            expect(match.sides).toEqual([
                { key: 'Q2', name: 'Риф Юнайтед' },
                { key: 'Q1', name: 'Порт-Вега' },
            ]);
            expect(match.league).toEqual({ key: 'L1', name: 'Портовая лига' });
            expect(match.variants).toEqual(
                expect.arrayContaining(['Rif — Port Vega'])
            );
            expect(match.showings).toHaveLength(1);
            expect(match.showings[0].shows).toHaveLength(3);
            // The studio slot opens at 09:30; two schedules agree on 10:00.
            expect(match.showings[0].startMs).toBe(DAY + 570 * MINUTE);
            expect(match.startMs).toBe(DAY + 600 * MINUTE);
            expect(guide.dictionary).toEqual({ built: '2031-04-01', teams: 2 });
        });

        it('names teams in English for a language the dictionary lacks', () => {
            const guide = findSportsGuide(sqlite, request({ locale: 'de' }));

            expect(guide.matches[0].title).toBe('Rif — Port Vega');
            expect(guide.matches[0].sides?.[0].name).toBe('Rif United');
            expect(guide.matches[0].league?.name).toBe('Harbour League');
        });

        it('still joins a transcribable pair by the spelling rules alone', () => {
            useTeamDictionary(null);

            const guide = findSportsGuide(
                sqlite,
                request({ selection: 'all', refresh: true })
            );

            expect(guide.matches).toHaveLength(1);
            expect(guide.matches[0].startMs).toBe(DAY + 600 * MINUTE);
            expect(guide.matches[0].known).toBeUndefined();
            expect(guide.matches[0].sides?.[0].key).toMatch(/^n:/);
            expect(guide.dictionary).toBeUndefined();
        });
    });

    it('never returns stream addresses, source URLs or credentials', () => {
        const text = JSON.stringify(findSportsGuide(sqlite, request()));
        expect(text).not.toMatch(/\.example|private|portal/);
    });

    it('votes per playlist: a live show on a foreign channel does not make a match live', () => {
        const guide = findSportsGuide(
            sqlite,
            request({ playlistId: 'list-xtream', parentalLockActive: true })
        );
        const [match] = guide.matches;
        // Only "Tides 2" is bound here: its show is a probable simulcast.
        expect(match.watch).toBe('live');
        expect(match.state).toBe('likelyLive');
        const name = guide.matches[0].showings[0].shows[1].options.map(
            (o) => o.name
        );
        expect(name).toEqual(['Tides 2', 'Tides Two']);
    });

    it('withholds locked Xtream categories and locked M3U groups while the lock is active', () => {
        const options = (extra: Record<string, unknown>) =>
            findSportsGuide(sqlite, request(extra))
                .matches[0].showings.flatMap((s) => s.shows)
                .flatMap((s) => s.options)
                .map((o) => o.name);
        expect(options({ parentalLockActive: true })).not.toContain(
            'Arena adults'
        );
        expect(
            options({
                parentalLockActive: true,
                lockedM3uGroups: { 'list-m3u': ['Sport'] },
            })
        ).toEqual(['Tides 2']);
        expect(options({ withholdCatalog: true })).toEqual([]);
    });

    it('widens to single-schedule matches on request or when nothing is confirmed', () => {
        const all = findSportsGuide(sqlite, request({ selection: 'all' }));
        expect(all.matches.map((m) => m.title)).toEqual([
            'Port Vega — Rif',
            'Willow — Bay',
        ]);
        expect(all.confirmedCount).toBe(1);
        expect(all.allCount).toBe(2);

        sqlite.exec("DELETE FROM epg_programs WHERE channel_id = 'tides.two'");
        const single = findSportsGuide(sqlite, request({ refresh: true }));
        expect(single.selection).toBe('all');
        expect(single.confirmedCount).toBe(0);
        expect(single.matches).toHaveLength(2);
    });

    it('judges only shows that have not ended when asked for what remains', () => {
        const later = { nowMs: DAY + 800 * MINUTE, remainingOnly: true };
        const [match] = findSportsGuide(sqlite, request(later)).matches;
        expect(match.watch).toBe('replay');
        expect(match.showings[0].ended).toBe(true);
        expect(
            findSportsGuide(
                sqlite,
                request({ nowMs: DAY + 1400 * MINUTE, remainingOnly: true })
            ).matches
        ).toEqual([]);
    });

    it('keeps the guide word for a match no channel of the list carries', () => {
        programme(
            'arena.one',
            ALPHA,
            1320,
            100,
            'Football: Cedar vs Dune LIVE'
        );
        const guide = findSportsGuide(
            sqlite,
            request({
                playlistId: 'list-xtream',
                parentalLockActive: true,
                selection: 'all',
                refresh: true,
            })
        );
        const match = guide.matches.find((m) => m.title === 'Cedar — Dune');
        // Arena One is not in this list: nothing to watch, still marked live.
        expect(match?.watch).toBe('unmatched');
        expect(match?.showings[0].state).toBe('live');
    });

    it('rescans when another connection changes a lock or a binding', () => {
        const dir = mkdtempSync(join(tmpdir(), 'sports-guide-'));
        const file = join(dir, 'app.db');
        const writer = new Database(file);
        sqlite.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
        const reader = new Database(file, { readonly: true });
        try {
            const names = () =>
                findSportsGuide(reader, request({ parentalLockActive: true }))
                    .matches[0].showings.flatMap((s) => s.shows)
                    .flatMap((s) => s.options)
                    .map((o) => o.name);
            expect(names()).toContain('Tides 2');
            writer.exec('UPDATE categories SET locked = 1 WHERE id = 1');
            expect(names()).not.toContain('Tides 2');
        } finally {
            reader.close();
            writer.close();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('reuses one scan for filter changes and rescans after a guide import', () => {
        const prepare = jest.spyOn(sqlite, 'prepare');
        const scans = () =>
            prepare.mock.calls.filter(([sql]) =>
                String(sql).includes('FROM epg_programs p LEFT JOIN')
            ).length;
        findSportsGuide(sqlite, request({ refresh: true }), 1000);
        findSportsGuide(sqlite, request({ playlistId: 'list-m3u' }), 2000);
        findSportsGuide(sqlite, request({ selection: 'all' }), 3000);
        expect(scans()).toBe(1);
        programme('arena.one', ALPHA, 1320, 100, 'Football: Cedar vs Dune');
        findSportsGuide(sqlite, request(), 4000);
        expect(scans()).toBe(2);
        // A scan in use is kept; one nobody asked for in a while is redone.
        findSportsGuide(sqlite, request(), 4000 + 6 * 60_000);
        expect(scans()).toBe(2);
        findSportsGuide(sqlite, request(), 4000 + 22 * 60_000);
        expect(scans()).toBe(3);
    });

    it('holds a scan per day', () => {
        const prepare = jest.spyOn(sqlite, 'prepare');
        const scans = () =>
            prepare.mock.calls.filter(([sql]) =>
                String(sql).includes('FROM epg_programs p LEFT JOIN')
            ).length;
        const tomorrow = {
            fromMs: DAY + 24 * 60 * MINUTE,
            toMs: DAY + 48 * 60 * MINUTE,
        };
        findSportsGuide(sqlite, request({ refresh: true }), 1000);
        findSportsGuide(sqlite, request({ ...tomorrow, refresh: true }), 2000);
        // Back and forth between the days reads no programme again.
        expect(findSportsGuide(sqlite, request(), 3000).matches).toHaveLength(
            1
        );
        findSportsGuide(sqlite, request(tomorrow), 4000);
        expect(scans()).toBe(2);
    });

    it('binds channels again without a new scan when only the catalog changed', () => {
        const dir = mkdtempSync(join(tmpdir(), 'sports-guide-'));
        const quote = (path: string) => path.replace(/'/g, "''");
        const guideFile = join(dir, 'guide.db');
        const catalogFile = join(dir, 'catalog.db');
        sqlite.exec(`VACUUM INTO '${quote(guideFile)}'`);
        sqlite.exec(`VACUUM INTO '${quote(catalogFile)}'`);
        // The guide file holds no playlists: they come from the catalog.
        const trim = new Database(guideFile);
        trim.pragma('foreign_keys = OFF');
        const objects = trim
            .prepare(
                `SELECT type, name FROM sqlite_master
                 WHERE type IN ('trigger', 'view')
                    OR (type = 'table' AND name IN ('playlists',
                        'playlist_payloads', 'playlist_document_meta',
                        'categories', 'content'))
                 ORDER BY type = 'table'`
            )
            .all() as { type: string; name: string }[];
        for (const { type, name } of objects) {
            trim.exec(`DROP ${type.toUpperCase()} IF EXISTS "${name}"`);
        }
        trim.close();
        const writer = new Database(catalogFile);
        const reader = new Database(guideFile, { readonly: true });
        reader.exec(`ATTACH '${quote(catalogFile)}' AS catalog`);
        try {
            const prepare = jest.spyOn(reader, 'prepare');
            const scans = () =>
                prepare.mock.calls.filter(([sql]) =>
                    String(sql).includes('FROM epg_programs p LEFT JOIN')
                ).length;
            const names = () =>
                findSportsGuide(reader, request({ parentalLockActive: true }))
                    .matches[0].showings.flatMap((s) => s.shows)
                    .flatMap((s) => s.options)
                    .map((o) => o.name);
            const before = names();
            expect(before).toContain('Tides 2');
            // What a viewed channel does: a write that changes no binding.
            // (SQLite skips an update that sets the same values.)
            writer.pragma('user_version = 901');
            expect(names()).toEqual(before);
            // A lock takes effect on the very next answer.
            writer.exec('UPDATE categories SET locked = 1 WHERE id = 1');
            expect(names()).not.toContain('Tides 2');
            writer.exec('UPDATE categories SET locked = 0 WHERE id = 1');
            expect(names()).toEqual(before);
            expect(scans()).toBe(1);
            // Kill switch: any commit to the catalog reads the guide again.
            process.env['IPTVNATOR_DISABLE_SPORTS_SCAN_REUSE'] = '1';
            writer.pragma('user_version = 902');
            expect(names()).toEqual(before);
            expect(scans()).toBe(2);
        } finally {
            delete process.env['IPTVNATOR_DISABLE_SPORTS_SCAN_REUSE'];
            reader.close();
            writer.close();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('rejects malformed and oversized requests before they reach the worker', () => {
        expect(normalizeSportsGuideRequest(null)).toBeNull();
        expect(
            normalizeSportsGuideRequest({ fromMs: 5, toMs: 5, nowMs: 5 })
        ).toBeNull();
        expect(
            normalizeSportsGuideRequest({
                fromMs: DAY,
                toMs: DAY + 30 * 24 * 60 * MINUTE,
                nowMs: DAY,
            })
        ).toBeNull();
        expect(
            normalizeSportsGuideRequest({
                fromMs: DAY,
                toMs: DAY + MINUTE,
                nowMs: DAY,
                playlistId: 7,
                selection: 'everything',
                lockedM3uGroups: { a: ['x', 5], b: 'no' },
                sport: ' hockey ',
                query: ' Willow ',
                air: 'live',
                mineOnly: true,
                follows: {
                    teams: ['n:willow', 99],
                    leagues: ['Q1'],
                    pins: ['n:bay/n:willow@2031-04-04'],
                },
                sql: 'DROP TABLE',
                liveOnly: true,
            })
        ).toEqual({
            fromMs: DAY,
            toMs: DAY + MINUTE,
            nowMs: DAY,
            selection: 'confirmed',
            remainingOnly: false,
            lockedM3uGroups: { a: ['x'] },
            withholdCatalog: false,
            refresh: false,
            sport: 'hockey',
            query: 'Willow',
            air: 'live',
            mineOnly: true,
            follows: {
                teams: ['n:willow'],
                leagues: ['Q1'],
                pins: ['n:bay/n:willow@2031-04-04'],
            },
        });
    });

    it('applies sport, search, live or replay, and mineOnly filters before the 400-match cap', () => {
        // Fill 405 earlier soccer matches so a later hockey match sits past the 400 cap.
        const syll = [
            'Alba',
            'Bora',
            'Cove',
            'Dune',
            'Elms',
            'Fern',
            'Glen',
            'Haze',
            'Isle',
            'Jade',
            'Kelp',
            'Lark',
            'Mist',
            'Noon',
            'Oaks',
            'Peak',
            'Quay',
            'Reed',
            'Sage',
            'Tide',
            'Vale',
            'Wave',
        ];
        const insert = sqlite.prepare(
            'INSERT INTO epg_programs (channel_id, source_url, start, stop, title) VALUES (?, ?, ?, ?, ?)'
        );
        const batch = sqlite.transaction(() => {
            for (let i = 0; i < 405; i++) {
                const start = 10 + (i % 500);
                const home = `${syll[Math.floor(i / 22)]} ${syll[i % 22]}`;
                const away = `${syll[Math.floor((i + 7) / 22) % 22]} ${syll[(i + 13) % 22]}`;
                insert.run(
                    'arena.one',
                    ALPHA,
                    iso(start),
                    iso(start + 90),
                    `Football: ${home} vs ${away}`
                );
            }
            insert.run(
                'arena.one',
                ALPHA,
                iso(1300),
                iso(1390),
                'Hockey: LateFrost vs NightStar LIVE'
            );
        });
        batch();

        const unfiltered = findSportsGuide(
            sqlite,
            request({ selection: 'all', refresh: true })
        );
        expect(unfiltered.matches).toHaveLength(400);
        expect(unfiltered.truncated).toBe(true);
        // Pre-cap facets expose sports past the 400-match slice.
        expect(unfiltered.facets?.sports).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ sport: 'hockey', count: 2 }),
            ])
        );

        const bySport = findSportsGuide(
            sqlite,
            request({ selection: 'all', sport: 'hockey' })
        );
        expect(bySport.truncated).toBe(false);
        expect(bySport.matches.map((m) => m.title)).toContain(
            'LateFrost — NightStar'
        );

        const byQuery = findSportsGuide(
            sqlite,
            request({ selection: 'all', query: 'nightstar' })
        );
        expect(byQuery.truncated).toBe(false);
        expect(byQuery.matches).toHaveLength(1);
        expect(byQuery.matches[0].title).toBe('LateFrost — NightStar');

        const byLive = findSportsGuide(
            sqlite,
            request({
                selection: 'all',
                sport: 'hockey',
                air: 'live',
                nowMs: DAY + 1310 * MINUTE,
            })
        );
        expect(byLive.matches.map((m) => m.title)).toContain(
            'LateFrost — NightStar'
        );

        const targetMatch = byQuery.matches[0];
        const teamKey = targetMatch.sides?.[0]?.key ?? '';
        const byMine = findSportsGuide(
            sqlite,
            request({
                selection: 'all',
                mineOnly: true,
                follows: { teams: [teamKey], leagues: [], pins: [] },
            })
        );
        expect(byMine.truncated).toBe(false);
        expect(byMine.matches).toHaveLength(1);
        expect(byMine.matches[0].title).toBe('LateFrost — NightStar');
    });
});
