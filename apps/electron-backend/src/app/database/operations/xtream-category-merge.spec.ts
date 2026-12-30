import type { SQL } from 'drizzle-orm';
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import type { AppDatabase } from '../database.types';
import {
    countContentRowsByCategory,
    deleteCategoriesWhere,
    deleteContentByCategoryGroups,
} from './catalog-deletion';
import { mergeXtreamCategories } from './xtream-category-merge';

jest.mock('./catalog-deletion', () => ({
    countContentRowsByCategory: jest.fn(async () => [
        { categoryId: 7, rowCount: 2 },
    ]),
    deleteCategoriesWhere: jest.fn(async () => undefined),
    deleteContentByCategoryGroups: jest.fn(async () => undefined),
}));
jest.mock('./category-visibility', () => ({
    applyExplicitCategoryVisibility: jest.fn(
        (_tx: unknown, _playlistId: string, values: unknown[]) => values
    ),
}));

type Upsert = {
    rows: Record<string, unknown>[];
    set: Record<string, unknown>;
};

function category(xtreamId: number, name = `Synthetic Group ${xtreamId}`) {
    return {
        id: 900 + xtreamId,
        playlistId: 'playlist-1',
        type: 'movies' as const,
        xtreamId,
        name,
        hidden: false,
        locked: false,
        providerOrder: xtreamId,
    };
}

function createDb(droppedIds: number[]) {
    const where = jest.fn<Promise<{ id: number }[]>, [SQL | undefined]>(
        async () => droppedIds.map((id) => ({ id }))
    );
    const upserts: Upsert[] = [];
    const tx = {
        select: () => ({ from: () => ({ where: () => ({ all: () => [] }) }) }),
        insert: () => ({
            values: (rows: Upsert['rows']) => ({
                onConflictDoUpdate: ({ set }: Pick<Upsert, 'set'>) => ({
                    run: () => upserts.push({ rows, set }),
                }),
            }),
        }),
    };
    const db = {
        select: () => ({ from: () => ({ where }) }),
        transaction: (write: (transaction: typeof tx) => void) => write(tx),
    } as unknown as AppDatabase;

    return { db, upserts, where };
}

function params(condition: SQL | undefined): unknown[] {
    return condition
        ? new SQLiteSyncDialect().sqlToQuery(condition).params
        : [];
}

describe('mergeXtreamCategories', () => {
    beforeEach(() => jest.clearAllMocks());

    it('removes a category the provider dropped, its content first', async () => {
        const { db, where } = createDb([7]);

        await mergeXtreamCategories(db, 'playlist-1', 'movies', [
            category(1),
            category(2),
        ]);

        // Dropped means: of this source and type, with a provider ID the new
        // answer does not list.
        expect(params(where.mock.calls[0][0])).toEqual([
            'playlist-1',
            'movies',
            1,
            2,
        ]);
        expect(countContentRowsByCategory).toHaveBeenCalledTimes(1);
        expect(deleteContentByCategoryGroups).toHaveBeenCalledWith(
            db,
            [{ categoryId: 7, rowCount: 2 }],
            { phase: 'deleting-content', control: expect.anything() }
        );
        expect(
            jest.mocked(deleteContentByCategoryGroups).mock
                .invocationCallOrder[0]
        ).toBeLessThan(
            jest.mocked(deleteCategoriesWhere).mock.invocationCallOrder[0]
        );
    });

    it('lets the worker serve queued requests between the delete commits', async () => {
        const { db } = createDb([7]);

        await mergeXtreamCategories(db, 'playlist-1', 'movies', [category(1)]);

        const control = jest.mocked(deleteContentByCategoryGroups).mock
            .calls[0][2].control;
        let resumed = false;
        const paused = Promise.resolve(control?.checkpoint?.()).then(() => {
            resumed = true;
        });
        // A resolved promise would resume here, before any queued message.
        await Promise.resolve();
        await Promise.resolve();
        expect(resumed).toBe(false);
        await paused;
        expect(resumed).toBe(true);
    });

    it('keeps the row IDs of the categories that stay', async () => {
        const { db, upserts } = createDb([]);

        await mergeXtreamCategories(db, 'playlist-1', 'movies', [
            category(1),
            category(2, 'Synthetic Group Renamed'),
        ]);

        expect(deleteContentByCategoryGroups).not.toHaveBeenCalled();
        expect(deleteCategoriesWhere).not.toHaveBeenCalled();
        expect(upserts).toHaveLength(1);
        // No row ID travels with the answer and none is rewritten: the
        // provider ID finds the saved row.
        expect(upserts[0].rows.map(({ id }) => id)).toEqual([
            undefined,
            undefined,
        ]);
        expect(upserts[0].rows.map(({ name }) => name)).toEqual([
            'Synthetic Group 1',
            'Synthetic Group Renamed',
        ]);
        expect(Object.keys(upserts[0].set).sort()).toEqual([
            'hidden',
            'locked',
            'name',
            'providerOrder',
            'rawCategoryId',
        ]);
    });

    it('names every saved category of the type when the answer lists none', async () => {
        const { db, upserts, where } = createDb([]);

        await mergeXtreamCategories(db, 'playlist-1', 'live', []);

        expect(params(where.mock.calls[0][0])).toEqual(['playlist-1', 'live']);
        expect(upserts).toEqual([]);
    });

    it('takes the first of two answers with the same provider ID', async () => {
        const { db, upserts } = createDb([]);

        await mergeXtreamCategories(db, 'playlist-1', 'movies', [
            category(1, 'Synthetic Group First'),
            category(1, 'Synthetic Group Second'),
        ]);

        expect(upserts[0].rows.map(({ name }) => name)).toEqual([
            'Synthetic Group First',
        ]);
    });
});
