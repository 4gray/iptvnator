import {
    buildCatalogueIndex,
    cataloguePage,
    MAX_INDEX_BYTES,
} from './catalogue-index';
import { catalogueWorkerRow, catalogueRow } from './catalogue-row';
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
