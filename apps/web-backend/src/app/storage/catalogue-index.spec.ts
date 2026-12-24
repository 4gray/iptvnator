import {
    buildCatalogueIndex,
    cataloguePage,
    MAX_INDEX_BYTES,
} from './catalogue-index';
import {
    catalogueWorkerRow,
    catalogueRow,
    catalogueCategories,
    MAX_CATEGORIES,
} from './catalogue-row';
import type {
    SourceDefinition,
    XtreamCatalogueQuery,
} from '@iptvnator/shared/interfaces';
const source: SourceDefinition = {
    id: 'synthetic',
    title: 'Synthetic catalog',
    kind: 'xtream',
    serverUrl: 'https://provider.invalid',
    username: 'synthetic-user',
    password: 'synthetic-secret',
};
const query: XtreamCatalogueQuery = {
    kind: 'movie',
    sort: 'recent',
    page: 0,
    limit: 40,
    q: '',
    category: '',
    refresh: false,
};

describe('bounded server catalogue index', () => {
    it('keeps provider order deterministic when normalized title comparisons tie', () => {
        const index = buildCatalogueIndex(
            [
                { stream_id: 2, name: 'Synthetic Title' },
                { stream_id: 1, name: 'synthetic title' },
            ],
            [],
            source,
            'movie',
            'synthetic-key',
            1
        );
        try {
            const result = cataloguePage(index, { ...query, sort: 'title' });
            expect(result.items.map((row) => row.stream_id)).toEqual([2, 1]);
        } finally {
            index.db.close();
        }
    });
    it('clones only bounded scalar catalogue fields and preserves invalid-ID rejection', () => {
        const raw = {
            stream_id: 7,
            name: 'Synthetic title',
            plot: 'x'.repeat(100000),
            unrelated: { password: 'synthetic-secret' },
            cover: ['https://art.invalid/poster.png', 'x'.repeat(3000)],
            stream_icon:
                'https://provider.invalid/art?password=synthetic-secret',
        };
        const projected = catalogueWorkerRow(raw, 'movie');
        expect(projected).toEqual({
            stream_id: 7,
            name: 'Synthetic title',
            cover: 'https://art.invalid/poster.png',
            stream_icon: raw.stream_icon,
        });
        expect(catalogueRow(projected, 'movie', source)).toEqual({
            stream_id: 7,
            name: 'Synthetic title',
            cover: 'https://art.invalid/poster.png',
        });
        expect(
            catalogueWorkerRow(
                { stream_id: 'x'.repeat(513), id: 7, name: 'Synthetic' },
                'movie'
            )
        ).toBeUndefined();
    });
    it.each([
        null,
        [],
        { name: 'Missing identity' },
        { id: '', name: 'Empty identity' },
        { id: 7, name: '   ' },
        { id: 7, name: { invalid: true } },
        { id: Number.NaN, name: 'Non-finite identity' },
    ])('rejects malformed catalogue titles %o', (value) => {
        expect(catalogueWorkerRow(value, 'movie')).toBeUndefined();
    });

    it('retains alternate numeric identity and title without leaking nested or oversized fields', () => {
        expect(
            catalogueWorkerRow(
                {
                    id: 7,
                    title: 'Synthetic',
                    year: 2026,
                    plot: { invalid: true },
                    country: 'x'.repeat(513),
                },
                'movie'
            )
        ).toEqual({ id: 7, title: 'Synthetic', year: 2026 });
        expect(
            catalogueWorkerRow(
                { series_id: '9', stream_id: 7, title: 'Synthetic series' },
                'series'
            )
        ).toMatchObject({ series_id: '9', title: 'Synthetic series' });
        expect(
            catalogueWorkerRow({ stream_id: 7, name: 'No series id' }, 'series')
        ).toBeUndefined();
    });

    it.each([
        'not a URL',
        'ftp://art.invalid/poster.png',
        'https://synthetic-user:synthetic-secret@art.invalid/poster.png',
        'https://art.invalid/poster.png?API_KEY=other',
        'https://art.invalid/poster.png?image=synthetic-secret',
        'https://art.invalid/synthetic%2Dsecret/poster.png',
        'https://art.invalid/%bad/poster.png',
        'https://art.invalid/' + 'x'.repeat(2050),
    ])('omits unsafe catalogue artwork %s', (stream_icon) => {
        expect(
            catalogueRow(
                { stream_id: 7, name: 'Synthetic', stream_icon },
                'movie',
                source
            )
        ).toEqual({ stream_id: 7, name: 'Synthetic' });
    });

    it('rejects malformed or oversized categories and keeps only valid scalar identities', () => {
        expect(
            catalogueCategories([
                null,
                { category_id: '', category_name: 'No identity' },
                { category_id: 1, category_name: { invalid: true } },
                { category_id: 'x'.repeat(129), category_name: 'Too long' },
                { category_id: 7, category_name: 'Synthetic' },
            ])
        ).toEqual([{ id: '7', name: 'Synthetic' }]);
        expect(() => catalogueCategories(null)).toThrow(
            'Server catalogue unavailable'
        );
        expect(() =>
            catalogueCategories(new Array(MAX_CATEGORIES + 1))
        ).toThrow('Server catalogue unavailable');
    });
    it('preserves harmless artwork query parameters and rejects malformed index input', () => {
        const stream_icon = 'https://art.invalid/poster.png?size=123';
        expect(
            catalogueRow(
                { stream_id: 7, name: 'Synthetic', stream_icon },
                'movie',
                source
            )
        ).toEqual({ stream_id: 7, name: 'Synthetic', stream_icon });
        expect(() =>
            buildCatalogueIndex(null, [], source, 'movie', 'synthetic-key', 1)
        ).toThrow('Server catalogue unavailable');
    });

    it('applies a category condition together with literal title search and rejects punctuation-only queries', () => {
        const index = buildCatalogueIndex(
            [
                { stream_id: 7, name: 'Synthetic title', category_id: '1' },
                { stream_id: 8, name: 'Synthetic title', category_id: '2' },
            ],
            [
                { category_id: '1', category_name: 'Synthetic category one' },
                { category_id: '2', category_name: 'Synthetic category two' },
            ],
            source,
            'movie',
            'synthetic-key',
            1
        );
        try {
            expect(
                cataloguePage(index, { ...query, q: 'Synthetic title' }).total
            ).toBe(2);
            expect(
                cataloguePage(index, {
                    ...query,
                    q: 'Synthetic title',
                    category: '1',
                }).items.map((row) => row.stream_id)
            ).toEqual([7]);
            expect(cataloguePage(index, { ...query, q: '?!' }).total).toBe(0);
        } finally {
            index.db.close();
        }
    });
    it('indexes a realistic large synthetic list once and serves a small sorted page without a whole-list sort', () => {
        const index = buildCatalogueIndex(
            Array.from({ length: 25000 }, (_, i) => ({
                stream_id: i + 1,
                name: `Synthetic ${i + 1}`,
                added: 1700000000 + i,
                category_id: '1',
            })),
            [{ category_id: '1', category_name: 'Synthetic' }],
            source,
            'movie',
            'synthetic-key',
            1
        );
        try {
            expect(index.bytes).toBeLessThan(MAX_INDEX_BYTES);
            const latest = cataloguePage(index, query);
            expect(latest.total).toBe(25000);
            expect(latest.items).toHaveLength(40);
            expect(latest.items[0].stream_id).toBe(25000);
            const exact = cataloguePage(index, {
                ...query,
                ids: ['1', '12456', 'missing'],
            });
            expect(exact.lookup).toBe(true);
            expect(exact.total).toBe(2);
            expect(exact.items.map((row) => row.stream_id)).toEqual([12456, 1]);
            const next = cataloguePage(index, { ...query, page: 1 });
            expect(next.items[0].stream_id).toBe(24960);
            expect(next.revision).toBe(latest.revision);
            const title = cataloguePage(index, {
                ...query,
                sort: 'title',
                q: 'synthetic 123',
            });
            expect(title.items[0].stream_id).toBe(123);
            expect(title.items).toHaveLength(40);
            for (const order of ['titleRank,ordinal', 'added DESC,ordinal']) {
                const plan = index.db
                    .prepare(
                        'EXPLAIN QUERY PLAN SELECT body FROM titles ORDER BY ' +
                            order +
                            ' LIMIT 40 OFFSET 40'
                    )
                    .all() as Array<{ detail: string }>;
                expect(plan.map((row) => row.detail).join(' ')).toMatch(
                    /USING INDEX titles_(title|recent)/
                );
                expect(plan.map((row) => row.detail).join(' ')).not.toContain(
                    'TEMP B-TREE'
                );
            }
        } finally {
            index.db.close();
        }
    });
});
