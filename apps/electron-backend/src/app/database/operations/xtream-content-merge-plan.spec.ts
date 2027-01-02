import type { XtreamContentValue } from './xtream-content-operation-steps';
import {
    planContentMerge,
    PROVIDER_ORDER_STEP,
    type StoredContentRow,
} from './xtream-content-merge-plan';

function value(
    xtreamId: number,
    overrides: Partial<XtreamContentValue> = {}
): XtreamContentValue {
    return {
        categoryId: 1,
        title: `Synthetic Film ${xtreamId}`,
        rating: '7.1',
        added: '1700000000',
        catalogAdded: 1700000000,
        posterUrl: `https://art.example.test/${xtreamId}.jpg`,
        epgChannelId: null,
        tvArchive: null,
        tvArchiveDuration: null,
        directSource: null,
        xtreamId,
        type: 'movie',
        ...overrides,
    };
}

function stored(
    id: number,
    xtreamId: number,
    providerOrder: number | null = null,
    overrides: Partial<XtreamContentValue> = {}
): StoredContentRow {
    const source = value(xtreamId, overrides);
    return {
        id,
        categoryId: source.categoryId,
        xtreamId,
        title: source.title,
        rating: source.rating ?? null,
        added: source.added ?? null,
        catalogAdded: source.catalogAdded ?? null,
        posterUrl: source.posterUrl ?? null,
        epgChannelId: source.epgChannelId ?? null,
        tvArchive: source.tvArchive ?? null,
        tvArchiveDuration: source.tvArchiveDuration ?? null,
        directSource: source.directSource ?? null,
        genre: source.genre ?? null,
        rawCategoryId: source.rawCategoryId ?? null,
        providerOrder,
    };
}

const STEP = PROVIDER_ORDER_STEP;

describe('planContentMerge', () => {
    it('writes nothing for the answer that is already saved', () => {
        const rows = [stored(10, 1), stored(11, 2), stored(12, 3)];

        expect(planContentMerge(rows, [value(1), value(2), value(3)])).toEqual({
            deletes: [],
            updates: [],
            inserts: [],
            positions: [],
            details: [],
            count: 3,
        });
    });

    it('compares values the way SQLite stored them', () => {
        const rows = [
            stored(10, 1, null, { title: '1984', rating: '', tvArchive: 0 }),
        ];
        const answer = value(1, {
            title: 1984 as unknown as string,
            rating: '',
            tvArchive: 0,
            catalogAdded: '1700000000' as unknown as number,
            epgChannelId: undefined,
        });

        expect(planContentMerge(rows, [answer]).updates).toEqual([]);
    });

    it('removes rows the provider no longer lists and reports changed ones', () => {
        const rows = [stored(10, 1), stored(11, 2), stored(12, 3)];
        const retitled = value(2, { title: 'Synthetic Film 2 Retitled' });
        const repainted = value(3, {
            posterUrl: 'https://art.example.test/3-new.jpg',
        });

        const plan = planContentMerge(rows, [retitled, repainted]);

        expect(plan.deletes).toEqual([10]);
        expect(plan.updates).toEqual([
            { id: 11, value: retitled, titleChanged: true },
            { id: 12, value: repainted, titleChanged: false },
        ]);
        expect(plan.count).toBe(2);
    });

    it('sets a genre apart from the other changes, so no whole row is rewritten for it', () => {
        const rows = [
            stored(10, 1),
            stored(11, 2, null, { genre: 'Drama' }),
            stored(12, 3, null, { genre: 'Drama' }),
            stored(13, 4),
        ];
        const renamed = value(4, { title: 'Renamed', genre: 'Comedy' });

        const plan = planContentMerge(rows, [
            value(1, { genre: 'Drama, Crime' }),
            value(2, { genre: 'Drama' }),
            value(3),
            renamed,
        ]);

        expect(plan.details).toEqual([
            [10, 'Drama, Crime', null],
            [12, null, null],
        ]);
        // A row that changes anyway carries its genre along.
        expect(plan.updates).toEqual([
            { id: 13, value: renamed, titleChanged: true },
        ]);
    });

    it('sets a raw category ID apart from the other changes', () => {
        const rows = [
            stored(10, 1, null, { genre: 'Drama' }),
            stored(11, 2, null, { rawCategoryId: '007' }),
            stored(12, 3, null, { rawCategoryId: '007' }),
            stored(13, 4),
        ];
        const rated = value(4, { rating: '9.0', rawCategoryId: '007' });

        const plan = planContentMerge(rows, [
            value(1, { genre: 'Drama', rawCategoryId: '007' }),
            value(2, { rawCategoryId: '007' }),
            value(3),
            rated,
        ]);

        // The genre that stays is written back with the ID.
        expect(plan.details).toEqual([
            [10, 'Drama', '007'],
            [12, null, null],
        ]);
        expect(plan.updates).toEqual([
            { id: 13, value: rated, titleChanged: false },
        ]);
    });

    it('treats the same provider ID in another category as another row', () => {
        const plan = planContentMerge(
            [stored(10, 1)],
            [value(1, { categoryId: 2 })]
        );

        expect(plan.deletes).toEqual([10]);
        expect(plan.inserts).toHaveLength(1);
    });

    it('keeps the first of two answers with the same key, as the import does', () => {
        const plan = planContentMerge(
            [],
            [value(1), value(1, { title: 'Synthetic Film 1 Again' }), value(2)]
        );

        expect(plan.inserts.map(({ title }) => title)).toEqual([
            'Synthetic Film 1',
            'Synthetic Film 2',
        ]);
        expect(plan.count).toBe(2);
    });

    it('places new items before and after kept rows without moving them', () => {
        const rows = [stored(10, 1), stored(11, 2)];

        const plan = planContentMerge(rows, [
            value(8),
            value(9),
            value(1),
            value(2),
            value(3),
        ]);

        expect(plan.positions).toEqual([]);
        expect(
            plan.inserts.map(({ xtreamId, providerOrder }) => [
                xtreamId,
                providerOrder,
            ])
        ).toEqual([
            [8, 10 - 2 * STEP],
            [9, 10 - STEP],
            [3, 11 + STEP],
        ]);
    });

    it('places new items between two kept rows that have room', () => {
        const rows = [stored(10, 1, 0), stored(11, 2, STEP)];

        const plan = planContentMerge(rows, [
            value(1),
            value(7),
            value(8),
            value(9),
            value(2),
        ]);

        expect(plan.positions).toEqual([]);
        expect(plan.inserts.map(({ providerOrder }) => providerOrder)).toEqual([
            STEP / 4,
            STEP / 2,
            (3 * STEP) / 4,
        ]);
    });

    it('renumbers the list once when two kept rows have no room between them', () => {
        const rows = [stored(10, 1), stored(11, 2), stored(12, 3, 2 * STEP)];

        const plan = planContentMerge(rows, [
            value(1),
            value(9),
            value(2),
            value(3),
        ]);

        // None of the kept rows sits at its new position yet.
        expect(plan.positions).toEqual([
            [10, 0],
            [11, 2 * STEP],
            [12, 3 * STEP],
        ]);
        expect(plan.inserts.map(({ providerOrder }) => providerOrder)).toEqual([
            STEP,
        ]);
    });

    it('renumbers when the provider reordered kept rows and skips rows already in place', () => {
        const rows = [
            stored(10, 1, 0),
            stored(11, 2, 2 * STEP),
            stored(12, 3, STEP),
        ];

        expect(
            planContentMerge(rows, [value(1), value(2), value(3)]).positions
        ).toEqual([
            [11, STEP],
            [12, 2 * STEP],
        ]);
    });

    it('keeps every later answer in provider order across many refreshes', () => {
        // A deterministic sequence of answers: items come and go at random
        // places and now and then swap, as a provider's list does over time.
        let seed = 20261225;
        const random = (below: number) => {
            seed = (seed * 48271) % 2147483647;
            return seed % below;
        };
        let rows: StoredContentRow[] = [];
        let listed: number[] = [];
        let nextRowId = 1;
        let nextItem = 1;

        for (let round = 0; round < 300; round += 1) {
            listed = listed.filter(() => random(10) > 0);
            for (let added = random(4); added > 0; added -= 1) {
                listed.splice(random(listed.length + 1), 0, nextItem);
                nextItem += 1;
            }
            if (listed.length > 1 && random(8) === 0) {
                const from = random(listed.length);
                const [moved] = listed.splice(from, 1);
                listed.splice(random(listed.length + 1), 0, moved);
            }

            const plan = planContentMerge(
                rows,
                listed.map((id) => value(id))
            );
            const moved = new Map(plan.positions);
            const removed = new Set(plan.deletes);
            rows = [
                ...rows
                    .filter(({ id }) => !removed.has(id))
                    .map((row) => ({
                        ...row,
                        providerOrder: moved.get(row.id) ?? row.providerOrder,
                    })),
                // The first import leaves positions empty: rows list by ID.
                ...plan.inserts.map((insert) => {
                    const row = stored(
                        nextRowId,
                        insert.xtreamId,
                        round === 0 ? null : insert.providerOrder
                    );
                    nextRowId += 1;
                    return row;
                }),
            ];

            const order = (row: StoredContentRow) =>
                row.providerOrder ?? row.id;
            const sorted = [...rows].sort((a, b) => order(a) - order(b));
            expect(sorted.map(({ xtreamId }) => xtreamId)).toEqual(listed);
            expect(new Set(sorted.map(order)).size).toBe(sorted.length);
        }
        expect(nextItem).toBeGreaterThan(300);
    });
});
