import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import {
    __databaseConnectionTestHooks as hooks,
    M3U_SEARCH_INDEX_STATE,
} from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';
import {
    buildM3uGlobalSearchResults,
    globalSearch,
} from './content.operations';
import {
    saveM3uDocumentMeta,
    getM3uDocumentMeta,
} from './m3u-document-meta.operations';
import { M3uSearchIndexBuilder } from './m3u-search-index-build.operations';
import { setM3uSearchIndexWorkListener } from './m3u-search-index-signal';
import { deletePlaylist, upsertAppPlaylist } from './playlist.operations';

/**
 * The index must return exactly what the document scan returns. Every case
 * runs the same search three ways: documents only (kill switch), a ready
 * index, and a library where only some playlists are indexed.
 */
const NAMES = [
    'Aurora One',
    'Aurora Two HD',
    'US: A&E',
    'İnşaat TV',
    'Éclair Cinéma',
    'tv 5',
    'TV Norte',
    'X-Men Channel',
    'Αθήνα News',
    'Sports 24/7',
    'aurorae borealis',
    'Zeta',
];
const TERMS = [
    'aurora',
    'auro',
    'ror',
    'aurora hd',
    'hd aurora',
    'A&E',
    'a e',
    'inş',
    'İnş',
    'eclair cinema',
    'tv',
    't',
    'tv 5',
    'x-men',
    'αθήνα',
    '24/7',
    'news',
    'group b',
    'b',
    'zeta',
    'nothing-here',
    '%',
    'a_r',
];

function channel(list: string, index: number, name: string) {
    return {
        id: `${list}-${index}`,
        url: `http://stream.example.test/${list}/${index}.ts`,
        name,
        group: { title: index % 2 === 0 ? 'Group A' : 'Group B' },
        tvg: {
            id: '',
            name: index % 3 === 0 ? `${name} alt` : '',
            url: '',
            logo: '',
            rec: '',
        },
        http: { referrer: '', 'user-agent': '', origin: '' },
        radio: 'false',
        raw: `#EXTINF:-1,${name}\nhttp://stream.example.test/${list}/${index}.ts`,
    };
}

function playlist(id: string, title: string, names = NAMES) {
    return {
        _id: id,
        title,
        url: `http://list.example.test/${id}.m3u`,
        count: names.length,
        favorites: [],
        recentlyViewed: [],
        hiddenGroupTitles: [] as string[],
        playlist: {
            header: {},
            items: names.map((name, index) => channel(id, index, name)),
        },
    };
}

describe('M3U channel search index', () => {
    let sqlite: Database.Database;
    let db: AppDatabase;
    let signals: number;

    beforeEach(() => {
        sqlite = new Database(':memory:');
        sqlite.pragma('foreign_keys = ON');
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
        hooks.createTables(sqlite);
        db = drizzle(sqlite, { schema });
        signals = 0;
        setM3uSearchIndexWorkListener(() => {
            signals += 1;
        });
        const env = { ...process.env };
        delete env['IPTVNATOR_DISABLE_M3U_SEARCH_INDEX'];
        delete env['IPTVNATOR_DISABLE_M3U_BROAD_PREFILTER'];
        jest.replaceProperty(process, 'env', env);
    });

    afterEach(() => {
        setM3uSearchIndexWorkListener(null);
        jest.restoreAllMocks();
        sqlite.close();
    });

    function build(batchSize = 5): number {
        const builder = new M3uSearchIndexBuilder(batchSize);
        let steps = 0;
        while (builder.step(sqlite) === 'pending') {
            steps += 1;
        }
        return steps;
    }

    const search = (term: string, excludeHidden = false, offset = 0) =>
        globalSearch(db, term, ['live'], excludeHidden, ['m3u'], {
            limit: 500,
            offset,
        });

    async function fromDocuments<T>(run: () => Promise<T>): Promise<T> {
        process.env['IPTVNATOR_DISABLE_M3U_SEARCH_INDEX'] = '1';
        try {
            return await run();
        } finally {
            delete process.env['IPTVNATOR_DISABLE_M3U_SEARCH_INDEX'];
        }
    }

    it('filters exact groups before the 5,000 match cap in both document and indexed paths', async () => {
        const fixture = playlist(
            'category-fixture',
            'Category fixture',
            Array.from({ length: 5101 }, () => 'Aurora match')
        );
        fixture.playlist.items.forEach((item, i) => {
            item.group.title = i === 5100 ? 'Chosen Group' : 'Hidden Group';
        });
        await upsertAppPlaylist(db, fixture);
        const options = {
            categorySelections: [
                {
                    version: 1 as const,
                    address: {
                        instanceId: 'instance',
                        sourceId: 'category-fixture',
                        sourceIncarnation: 'inc',
                        provider: 'm3u' as const,
                        section: 'live' as const,
                        scope: 'shared' as const,
                    },
                    baseline: {
                        revision: 1,
                        defaultEnabled: false,
                        choices: [
                            { categoryId: 'Chosen Group', enabled: true },
                        ],
                    },
                    overrides: null,
                    etag: '"revision1"',
                },
            ],
        };
        const run = () =>
            globalSearch(db, 'aurora', ['live'], false, ['m3u'], options);
        expect((await fromDocuments(run)).map((row) => row.id)).toEqual([
            'category-fixture::category-fixture-5100',
        ]);
        build(200);
        expect((await run()).map((row) => row.id)).toEqual([
            'category-fixture::category-fixture-5100',
        ]);
        expect(
            await globalSearch(db, 'aurora', ['live'], false, ['m3u'], {
                categorySelections: [],
            })
        ).toEqual([]);
    });

    it('preserves local channel hiding under a linked group choice without changing legacy sources', async () => {
        const linked = playlist('linked', 'Synthetic linked', [
            'Synthetic visible',
            'Synthetic excluded',
            'Synthetic member',
        ]);
        const legacy = playlist('legacy', 'Synthetic legacy', [
            'Synthetic legacy hidden',
            'Synthetic legacy visible',
        ]);
        await upsertAppPlaylist(db, {
            ...linked,
            hiddenGroupTitles: ['Group A'],
            channelVisibility: {
                version: 1,
                entries: {},
                rules: [{ id: 'hidden', pattern: 'member' }],
                onlySelected: [],
            },
        });
        await upsertAppPlaylist(db, {
            ...legacy,
            hiddenGroupTitles: ['Group A'],
        });
        const policy = {
            categorySelections: [
                {
                    version: 1 as const,
                    address: {
                        instanceId: 'fixture',
                        sourceId: 'linked',
                        sourceIncarnation: 'inc',
                        provider: 'm3u' as const,
                        section: 'live' as const,
                        scope: 'shared' as const,
                    },
                    baseline: {
                        revision: 1,
                        defaultEnabled: false,
                        choices: [{ categoryId: 'Group A', enabled: true }],
                    },
                    overrides: null,
                    etag: '"verified"',
                },
            ],
            categorySelectionLegacySources: [
                {
                    sourceId: 'legacy',
                    provider: 'm3u' as const,
                    section: 'live' as const,
                },
            ],
        };
        const run = async () =>
            (
                await globalSearch(
                    db,
                    'synthetic',
                    ['live'],
                    true,
                    ['m3u'],
                    policy
                )
            )
                .map((row) => row.title)
                .sort();
        const expected = ['Synthetic legacy visible', 'Synthetic visible'];
        expect(await fromDocuments(run)).toEqual(expected);
        build(2);
        expect(await run()).toEqual(expected);
        // FTS can match the name and group separately. The scorer still
        // requires a match within a single field after visibility filtering.
        expect(
            await globalSearch(
                db,
                'synthetic group',
                ['live'],
                true,
                ['m3u'],
                policy
            )
        ).toEqual([]);
        const row = {
            id: 'linked',
            name: 'Synthetic linked',
            payload: JSON.stringify(linked),
        };
        expect(
            buildM3uGlobalSearchResults([row], 'synthetic', true, policy)
                .map((item) => item.title)
                .sort()
        ).toEqual(['Synthetic member', 'Synthetic visible']);
        expect(
            buildM3uGlobalSearchResults([row], 'synthetic', true, 1)
        ).toHaveLength(1);
    });

    it('treats an exact empty group differently from whitespace and literal labels, including legacy indices', async () => {
        const fixture = playlist('group-identity', 'Group identity', [
            'Aurora empty',
            'Aurora whitespace',
            'Aurora label',
            'Aurora padded',
            'Aurora exact',
            'Aurora star',
            'Aurora missing group',
            'Aurora missing title',
        ]);
        ['', '  ', 'Ungrouped', ' News ', 'News', '*'].forEach((group, i) => {
            fixture.playlist.items[i].group.title = group;
        });
        // Older persisted M3U documents may omit a group or its title entirely.
        Reflect.deleteProperty(fixture.playlist.items[6], 'group');
        Reflect.deleteProperty(fixture.playlist.items[7].group, 'title');
        await upsertAppPlaylist(db, fixture);
        const run = (
            defaultEnabled: boolean,
            enabled: boolean,
            categoryId = ''
        ) =>
            globalSearch(db, 'aurora', ['live'], false, ['m3u'], {
                categorySelections: [
                    {
                        version: 1,
                        address: {
                            instanceId: 'instance',
                            sourceId: 'group-identity',
                            sourceIncarnation: 'inc',
                            provider: 'm3u',
                            section: 'live',
                            scope: 'shared',
                        },
                        baseline: {
                            revision: 1,
                            defaultEnabled,
                            choices: [{ categoryId, enabled }],
                        },
                        overrides: null,
                        etag: '"revision1"',
                    },
                ],
            });
        const verify = async () => {
            expect(
                (await run(false, true)).map((row) => row.title).sort()
            ).toEqual([
                'Aurora empty',
                'Aurora missing group',
                'Aurora missing title',
            ]);
            expect(
                (await run(false, true, '  ')).map((row) => row.title)
            ).toEqual(['Aurora whitespace']);
            expect(
                (await run(false, true, ' News ')).map((row) => row.title)
            ).toEqual(['Aurora padded']);
            expect(
                (await run(false, true, 'News')).map((row) => row.title)
            ).toEqual(['Aurora exact']);
            expect(
                (await run(true, false)).map((row) => row.title).sort()
            ).toEqual([
                'Aurora exact',
                'Aurora label',
                'Aurora padded',
                'Aurora star',
                'Aurora whitespace',
            ]);
        };
        await fromDocuments(verify);
        build(2);
        expect(
            sqlite
                .prepare(
                    "SELECT json_extract(hidden_groups,'$.exactGroupIdentity') AS exact FROM m3u_search_index"
                )
                .get()
        ).toEqual({ exact: 1 });
        await verify();
        // Previous exact-group indices serialized an absent group as null.
        // Those ready rows must agree with fresh documents without reimporting.
        expect(
            sqlite
                .prepare(
                    "UPDATE m3u_search_fts SET channel=json_set(channel,'$.categoryGroupId',NULL) WHERE json_extract(channel,'$.name') LIKE 'Aurora missing%' AND json_extract(channel,'$.categoryGroupId') = ''"
                )
                .run().changes
        ).toBe(2);
        await verify();
        // Simulate a previous version's derived index including trimmed groups.
        sqlite.exec("UPDATE m3u_search_index SET hidden_groups='[]'");
        sqlite.exec(
            "UPDATE m3u_search_fts SET channel=json_remove(channel,'$.categoryGroupId')"
        );
        await verify(); // old ready rows must not be trusted for exact selection
        const legacy = await globalSearch(db, 'aurora', ['live'], false, [
            'm3u',
        ]);
        expect(
            legacy.filter(
                (row) => row.source_type === 'm3u' && row.group_title === ''
            ).length
        ).toBe(4);
        build(2);
        expect(
            sqlite
                .prepare(
                    "SELECT json_extract(hidden_groups,'$.exactGroupIdentity') AS exact FROM m3u_search_index"
                )
                .get()
        ).toEqual({ exact: 1 });
        await verify();
        const raw = await run(true, false);
        expect(
            raw
                .filter((row) => row.source_type === 'm3u')
                .map((row) => row.group_title)
        ).toContain(' News ');
    });

    const state = () =>
        sqlite
            .prepare(
                'SELECT playlist_id AS id, state, last_rowid - first_rowid + 1 AS rows FROM m3u_search_index ORDER BY playlist_id'
            )
            .all();
    const ftsRows = () =>
        (
            sqlite
                .prepare('SELECT count(*) AS n FROM m3u_search_fts')
                .get() as {
                n: number;
            }
        ).n;

    /**
     * Every channel of every playlist through the scorer: what search
     * means. The document scan can return less, because its LIKE prefilter
     * folds ASCII case only ("eclair" does not reach "Éclair").
     */
    const scored = (term: string) =>
        buildM3uGlobalSearchResults(
            sqlite
                .prepare(
                    `SELECT p.id, p.name, pp.payload FROM playlists p
                     JOIN playlist_payloads pp ON pp.playlist_id = p.id
                     ORDER BY p.name, p.id`
                )
                .all() as Array<{ id: string; name: string; payload: string }>,
            term,
            false,
            { limit: 500, offset: 0 }
        );
    const ids = (results: Array<{ id: unknown }>) =>
        results.map((item) => String(item.id));

    it('returns every channel the scorer accepts, and no other', async () => {
        await upsertAppPlaylist(db, playlist('list-b', 'Beta'));
        await upsertAppPlaylist(db, playlist('list-a', 'Alpha'));
        build();
        expect(state()).toEqual([
            { id: 'list-a', state: M3U_SEARCH_INDEX_STATE.Ready, rows: 12 },
            { id: 'list-b', state: M3U_SEARCH_INDEX_STATE.Ready, rows: 12 },
        ]);
        const counts = new Map<string, number>();
        for (const term of TERMS) {
            const found = await search(term);
            expect({ term, found }).toEqual({ term, found: scored(term) });
            const scanned = await fromDocuments(() => search(term));
            expect(ids(found)).toEqual(expect.arrayContaining(ids(scanned)));
            counts.set(term, found.length);
        }
        expect(counts.get('aurora')).toBe(6);
        expect(counts.get('eclair cinema')).toBe(2);
        expect(counts.get('nothing-here')).toBe(0);
        expect(counts.get('tv')).toBeGreaterThan(0);
        expect(signals).toBe(2);
    });

    it('reads a playlist without an index from its document', async () => {
        await upsertAppPlaylist(db, playlist('list-b', 'Beta'));
        await upsertAppPlaylist(db, playlist('list-a', 'Alpha'));
        build();
        // Sorts between the two.
        await upsertAppPlaylist(
            db,
            playlist('list-c', 'Alpha 2', NAMES.slice().reverse())
        );
        signals = 0;
        for (const term of TERMS) {
            const found = await search(term);
            const scanned = await fromDocuments(() => search(term));
            const all = scored(term);
            expect(ids(found)).toEqual(expect.arrayContaining(ids(scanned)));
            expect(ids(all)).toEqual(expect.arrayContaining(ids(found)));
            if (ids(scanned).length === ids(all).length) {
                expect({ term, found }).toEqual({ term, found: all });
            }
        }
        // Every search that ran: '%' has nothing to search for.
        expect(signals).toBe(TERMS.length - 1);
        build();
        for (const term of TERMS) {
            expect(ids(await search(term))).toEqual(ids(scored(term)));
        }
    });

    it('keeps the first matches in playlist and channel order at the limit', async () => {
        const many = Array.from({ length: 5_200 }, (_, index) =>
            index % 2 === 0 ? `Aurora ${index}` : `Borealis ${index}`
        );
        await upsertAppPlaylist(db, playlist('list-b', 'Beta', many));
        await upsertAppPlaylist(db, playlist('list-a', 'Alpha', many));
        build(1_000);
        for (const term of ['aurora', 'ora', 'group a']) {
            for (const offset of [0, 4_900]) {
                const expected = await fromDocuments(() =>
                    search(term, false, offset)
                );
                const found = await search(term, false, offset);
                expect(found.map((item) => item.id)).toEqual(
                    expected.map((item) => item.id)
                );
                expect(found.length).toBe(offset === 0 ? 500 : 100);
            }
        }
    });

    it('stops at the limit in playlist order whatever the insert order', async () => {
        const many = Array.from(
            { length: 6_000 },
            (_, index) => `Aurora ${index}`
        );
        // Inserted last, sorts first.
        await upsertAppPlaylist(db, playlist('list-z', 'Beta', many));
        await upsertAppPlaylist(db, playlist('list-y', 'Gamma', many));
        await upsertAppPlaylist(db, playlist('list-x', 'Alpha', many));
        build(2_000);
        const found = await search('aurora');
        const expected = await fromDocuments(() => search('aurora'));
        expect(ids(found)).toEqual(ids(expected));
        expect(new Set(found.map((item) => item.playlist_id))).toEqual(
            new Set(['list-x'])
        );
    });

    it('parses no document once the limit is reached', async () => {
        const many = Array.from(
            { length: 6_000 },
            (_, index) => `Aurora ${index}`
        );
        for (const [id, title] of [
            ['list-c', 'Gamma'],
            ['list-a', 'Alpha'],
            ['list-b', 'Beta'],
        ]) {
            await upsertAppPlaylist(db, playlist(id, title, many));
        }
        const parse = jest.spyOn(JSON, 'parse');
        const documentsParsed = () =>
            parse.mock.calls.filter(([text]) => String(text).length > 100_000)
                .length;
        const unindexed = await search('aurora');
        expect(documentsParsed()).toBe(1);
        parse.mockClear();
        const scanned = await fromDocuments(() => search('aurora'));
        expect(documentsParsed()).toBe(1);
        parse.mockRestore();
        expect(ids(unindexed)).toEqual(ids(scanned));
        expect(new Set(scanned.map((item) => item.playlist_id))).toEqual(
            new Set(['list-a'])
        );
    });

    it('keeps SQLite order for names outside the BMP and finds two-character tokens there', async () => {
        const many = Array.from(
            { length: 5_200 },
            (_, index) => `Aurora ${index}`
        );
        await upsertAppPlaylist(
            db,
            playlist('list-a', '\uFF21 playlist', many)
        );
        await upsertAppPlaylist(
            db,
            playlist('list-b', '\u{1F600} playlist', [
                ...many,
                'BS \u{20BB7}\u91CE\u653E\u9001',
            ])
        );
        const scanned = await fromDocuments(() => search('aurora'));
        const term = '\u{20BB7}\u91CE';
        const scannedToken = await fromDocuments(() => search(term));
        build(2_000);
        expect(ids(await search('aurora'))).toEqual(ids(scanned));
        expect(scannedToken.length).toBe(1);
        expect(ids(await search(term))).toEqual(ids(scannedToken));
    });

    it('cleans up after a deleted playlist and asks for it', async () => {
        await upsertAppPlaylist(db, playlist('list-a', 'Alpha'));
        build();
        signals = 0;
        await deletePlaylist(db, 'list-a');
        expect(signals).toBe(1);
        build();
        expect(ftsRows()).toBe(0);
        expect(state()).toEqual([]);
    });

    it('reads only the hidden groups of the saved fields', async () => {
        await upsertAppPlaylist(db, playlist('list-a', 'Alpha'));
        build();
        saveM3uDocumentMeta(db, {
            ...getM3uDocumentMeta(db, 'list-a'),
            hiddenGroupTitles: ['Group B'],
            favorites: Array.from(
                { length: 500 },
                (_, index) => `http://stream.example.test/favorite/${index}`
            ),
        });
        const statement = Object.getPrototypeOf(sqlite.prepare('SELECT 1'));
        const original = statement.iterate as (
            ...args: unknown[]
        ) => Iterable<unknown>;
        const rows: unknown[] = [];
        jest.spyOn(statement, 'iterate').mockImplementation(function* (
            this: unknown,
            ...args: unknown[]
        ) {
            for (const row of original.apply(this, args)) {
                rows.push(row);
                yield row;
            }
        });
        const titles = (await search('aurora', true)).map((item) => item.title);
        expect(titles).toEqual(['Aurora One', 'aurorae borealis']);
        expect(rows.length).toBe(3);
        expect(JSON.stringify(rows)).not.toContain('favorite');
    });

    it('applies hidden channels from the document and from saved fields', async () => {
        const hiding = (pattern: string) => ({
            version: 1,
            entries: {},
            rules: [{ id: 'r', pattern }],
            onlySelected: [],
        });
        await upsertAppPlaylist(db, {
            ...playlist('list-a', 'Alpha'),
            channelVisibility: hiding('borealis'),
        });
        build();
        const titles = async () =>
            (await search('aurora', true)).map((item) => item.title);
        const all = (await search('aurora', false)).map((item) => item.title);
        expect(await titles()).toEqual(
            all.filter((title) => !title.includes('borealis'))
        );
        saveM3uDocumentMeta(db, {
            ...getM3uDocumentMeta(db, 'list-a'),
            channelVisibility: hiding('Aurora One'),
        });
        expect(await titles()).toEqual(
            all.filter((title) => title !== 'Aurora One')
        );
    });

    it('applies hidden groups from the document and from saved fields', async () => {
        await upsertAppPlaylist(db, {
            ...playlist('list-a', 'Alpha'),
            hiddenGroupTitles: ['Group B'],
        });
        build();
        const titles = async () =>
            (await search('aurora', true)).map((item) => item.title);
        expect(await titles()).toEqual(['Aurora One', 'aurorae borealis']);

        saveM3uDocumentMeta(db, {
            ...getM3uDocumentMeta(db, 'list-a'),
            hiddenGroupTitles: ['Group A'],
        });
        expect(state()).toEqual([
            { id: 'list-a', state: M3U_SEARCH_INDEX_STATE.Ready, rows: 12 },
        ]);
        expect(await titles()).toEqual(['Aurora Two HD']);
        expect((await search('aurora', false)).length).toBe(3);
    });

    it('goes stale when the document is written and is rebuilt', async () => {
        await upsertAppPlaylist(db, playlist('list-a', 'Alpha'));
        build();
        await upsertAppPlaylist(
            db,
            playlist('list-a', 'Alpha', ['Nimbus One', 'Nimbus Two'])
        );
        expect(state()).toEqual([
            { id: 'list-a', state: M3U_SEARCH_INDEX_STATE.Stale, rows: 12 },
        ]);
        // Until the rebuild the document answers.
        expect((await search('nimbus')).map((item) => item.title)).toEqual([
            'Nimbus One',
            'Nimbus Two',
        ]);
        expect(await search('aurora')).toEqual([]);

        build();
        expect(state()).toEqual([
            { id: 'list-a', state: M3U_SEARCH_INDEX_STATE.Ready, rows: 2 },
        ]);
        expect(ftsRows()).toBe(2);
        expect((await search('nimbus')).length).toBe(2);
    });

    it('removes the rows of a deleted playlist', async () => {
        await upsertAppPlaylist(db, playlist('list-a', 'Alpha'));
        await upsertAppPlaylist(db, playlist('list-b', 'Beta'));
        build();
        await deletePlaylist(db, 'list-a');
        expect((await search('aurora')).length).toBe(3);
        build();
        expect(state()).toEqual([
            { id: 'list-b', state: M3U_SEARCH_INDEX_STATE.Ready, rows: 12 },
        ]);
        expect(ftsRows()).toBe(12);
    });

    it('abandons a build when the document changes under it and after a crash', async () => {
        await upsertAppPlaylist(db, playlist('list-a', 'Alpha'));
        const builder = new M3uSearchIndexBuilder(5);
        builder.step(sqlite); // claims and parses
        builder.step(sqlite); // first batch
        expect(state()).toEqual([
            { id: 'list-a', state: M3U_SEARCH_INDEX_STATE.Building, rows: 5 },
        ]);
        // Not searched from a half-built index.
        expect((await search('aurora')).length).toBe(3);

        await upsertAppPlaylist(db, playlist('list-a', 'Alpha', ['Nimbus']));
        builder.step(sqlite); // sees the stale row, writes nothing
        expect(ftsRows()).toBe(5);
        while (builder.step(sqlite) === 'pending');
        expect(state()).toEqual([
            { id: 'list-a', state: M3U_SEARCH_INDEX_STATE.Ready, rows: 1 },
        ]);
        expect(ftsRows()).toBe(1);

        // A worker that died mid-build leaves a Building row behind.
        await upsertAppPlaylist(db, playlist('list-b', 'Beta'));
        const dying = new M3uSearchIndexBuilder(5);
        dying.step(sqlite);
        dying.step(sqlite);
        build();
        expect(state()).toEqual([
            { id: 'list-a', state: M3U_SEARCH_INDEX_STATE.Ready, rows: 1 },
            { id: 'list-b', state: M3U_SEARCH_INDEX_STATE.Ready, rows: 12 },
        ]);
        expect(ftsRows()).toBe(13);
        expect((await search('aurora')).length).toBe(3);
    });

    it('indexes nothing for a document in the playlists row or another source type', async () => {
        await upsertAppPlaylist(db, playlist('list-a', 'Alpha'));
        build();
        // What a release without the payload table writes.
        const { payload } = sqlite
            .prepare(
                'SELECT payload FROM playlist_payloads WHERE playlist_id = ?'
            )
            .get('list-a') as { payload: string };
        sqlite
            .prepare('UPDATE playlists SET payload = ? WHERE id = ?')
            .run(payload.replace(/Aurora/g, 'Meridian'), 'list-a');
        expect((await search('meridian')).length).toBe(2);
        expect(await search('aurora one')).toEqual([]);
        expect(build()).toBe(0);
    });

    it('answers in one statement whether or not an index exists', async () => {
        await upsertAppPlaylist(db, playlist('list-a', 'Alpha'));
        const count = async () => {
            const prepare = jest.spyOn(sqlite, 'prepare');
            await search('aurora');
            const statements = prepare.mock.calls.length;
            prepare.mockRestore();
            return statements;
        };
        expect(await count()).toBe(1);
        build();
        expect(await count()).toBe(1);
    });
});
