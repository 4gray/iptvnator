import type { AppDatabase } from '../database.types';
import * as schema from '@iptvnator/shared/database/schema';
import {
    getAllCategories,
    getCategories,
    saveCategories,
    setCategoryLocks,
} from './category.operations';
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import type { SQL } from 'drizzle-orm';
import { setParentalLockActive } from '../parental-lock-state';
import * as categoryMerge from './xtream-category-merge';

function renderSql(query: SQL): string {
    return new SQLiteSyncDialect().sqlToQuery(query).sql;
}

// Renderer consumers (XCategoryFromDb/XtreamCategoryFromDb) expect category
// rows in this snake_case wire shape. A bare select() would return Drizzle's
// camelCase property names and silently break the playlist backup
// export/restore (issue #1017).
const categoryWireShape = {
    id: schema.categories.id,
    playlist_id: schema.categories.playlistId,
    name: schema.categories.name,
    type: schema.categories.type,
    xtream_id: schema.categories.xtreamId,
    rawCategoryId: schema.categories.rawCategoryId,
    hidden: schema.categories.hidden,
    locked: schema.categories.locked,
};

function createDbMock(existingCount = 0) {
    const where = jest.fn().mockImplementation(() =>
        Object.assign(Promise.resolve([{ count: existingCount }]), {
            get: jest.fn().mockReturnValue(undefined),
            all: jest.fn().mockReturnValue([]),
        })
    );
    const from = jest.fn().mockReturnValue({ where });
    const select = jest.fn().mockReturnValue({ from });
    const onConflictDoNothing = jest.fn().mockReturnValue({ run: jest.fn() });
    const values = jest.fn().mockReturnValue({ onConflictDoNothing });
    const insert = jest.fn().mockReturnValue({ values });
    const db = { select, insert } as unknown as AppDatabase;
    Object.assign(db, {
        transaction: jest.fn((callback: (tx: AppDatabase) => unknown) =>
            callback(db)
        ),
    });

    return {
        db,
        insert,
        values,
        onConflictDoNothing,
        select,
        from,
        where,
    };
}

describe('category.operations', () => {
    it('orders visible categories by provider position with an insertion order fallback', async () => {
        const orderBy = jest
            .fn<Promise<unknown[]>, [SQL, typeof schema.categories.id]>()
            .mockResolvedValue([]);
        const where = jest.fn().mockReturnValue({ orderBy });
        const from = jest.fn().mockReturnValue({ where });
        const select = jest.fn().mockReturnValue({ from });
        const db = {
            select,
        } as unknown as AppDatabase;

        await getCategories(db, 'playlist-1', 'live');

        const [providerOrder, fallback] = orderBy.mock.calls[0];
        expect(renderSql(providerOrder)).toBe(
            'coalesce("categories"."provider_order", "categories"."id")'
        );
        expect(fallback).toBe(schema.categories.id);
        expect(select).toHaveBeenCalledWith(categoryWireShape);
    });

    it('preserves the category wire fields and reads the editor’s raw provider ID', async () => {
        const orderBy = jest.fn().mockResolvedValue([]);
        const where = jest.fn().mockReturnValue({ orderBy });
        const from = jest.fn().mockReturnValue({ where });
        const select = jest.fn().mockReturnValue({ from });
        const db = {
            select,
        } as unknown as AppDatabase;

        await getAllCategories(db, 'playlist-1', 'movies');

        expect(select).toHaveBeenCalledWith({
            ...categoryWireShape,
            rawCategoryId: schema.categories.rawCategoryId,
        });
    });

    it('restores hidden categories when Xtream API category IDs are strings', async () => {
        const { db, values, insert } = createDbMock();

        await saveCategories(
            db,
            'playlist-1',
            [
                { category_name: 'News', category_id: '101' },
                { category_name: 'Sports', category_id: '102' },
            ],
            'live',
            [102]
        );

        expect(insert).toHaveBeenCalled();
        expect(values).toHaveBeenCalledWith([
            {
                playlistId: 'playlist-1',
                name: 'News',
                type: 'live',
                xtreamId: 101,
                rawCategoryId: '101',
                hidden: false,
                locked: false,
            },
            {
                playlistId: 'playlist-1',
                name: 'Sports',
                type: 'live',
                xtreamId: 102,
                rawCategoryId: '102',
                hidden: true,
                locked: false,
            },
        ]);
    });

    it('skips categories whose Xtream IDs are not numeric', async () => {
        const { db, values } = createDbMock();

        await saveCategories(
            db,
            'playlist-1',
            [
                { category_name: 'Valid', category_id: '201' },
                { category_name: 'Broken', category_id: 'not-a-number' },
            ],
            'movies',
            [201]
        );

        expect(values).toHaveBeenCalledWith([
            {
                playlistId: 'playlist-1',
                name: 'Valid',
                type: 'movies',
                xtreamId: 201,
                rawCategoryId: '201',
                hidden: true,
                locked: false,
            },
        ]);
    });

    it('does not insert categories when all Xtream IDs are invalid', async () => {
        const { db, insert } = createDbMock();

        await saveCategories(
            db,
            'playlist-1',
            [{ category_name: 'Broken', category_id: 'not-a-number' }],
            'series',
            [301]
        );

        expect(insert).not.toHaveBeenCalled();
    });
});

describe('category.operations parental lock', () => {
    afterEach(() => {
        setParentalLockActive(false);
    });

    function createReadDb() {
        const orderBy = jest.fn().mockResolvedValue([]);
        const where = jest.fn().mockReturnValue({ orderBy });
        const from = jest.fn().mockReturnValue({ where });
        const select = jest.fn().mockReturnValue({ from });
        return { db: { select } as unknown as AppDatabase, where };
    }

    it('leaves saved categories alone when no refresh kept the rows to merge', async () => {
        const { db, insert } = createDbMock(2);
        const merge = jest.spyOn(categoryMerge, 'mergeXtreamCategories');

        await expect(
            saveCategories(
                db,
                'playlist-1',
                [{ category_name: 'News', category_id: '101' }],
                'movies'
            )
        ).resolves.toEqual({ success: true });

        expect(merge).not.toHaveBeenCalled();
        expect(insert).not.toHaveBeenCalled();
        merge.mockRestore();
    });

    it('merges the answer into saved categories when a refresh kept the rows', async () => {
        const { db, insert, where } = createDbMock(2);
        const marker = jest.fn().mockReturnValue({ value: 'armed' });
        where.mockImplementation(() =>
            Object.assign(Promise.resolve([{ count: 2 }]), { get: marker })
        );
        const merge = jest
            .spyOn(categoryMerge, 'mergeXtreamCategories')
            .mockResolvedValue(undefined);

        await expect(
            saveCategories(
                db,
                'playlist-1',
                [
                    { category_name: 'News', category_id: '101' },
                    { category_name: 'Sports', category_id: '102' },
                ],
                'movies',
                [102]
            )
        ).resolves.toEqual({ success: true });

        // The marker is read for the content type the section is saved as.
        expect(marker).toHaveBeenCalledTimes(1);
        expect(
            new SQLiteSyncDialect().sqlToQuery(where.mock.calls[1][0] as SQL)
                .params
        ).toEqual(['xtream-catalog-merge:playlist-1:movie']);
        // The provider's order is recorded and no row ID is named: the merge
        // finds each kept category by its provider ID.
        expect(merge).toHaveBeenCalledWith(db, 'playlist-1', 'movies', [
            {
                id: undefined,
                providerOrder: 0,
                playlistId: 'playlist-1',
                name: 'News',
                type: 'movies',
                xtreamId: 101,
                rawCategoryId: '101',
                hidden: false,
                locked: false,
            },
            {
                id: undefined,
                providerOrder: 1,
                playlistId: 'playlist-1',
                name: 'Sports',
                type: 'movies',
                xtreamId: 102,
                rawCategoryId: '102',
                hidden: true,
                locked: false,
            },
        ]);
        expect(insert).not.toHaveBeenCalled();
        merge.mockRestore();
    });

    it('adds the locked filter to visible-category reads only while active', async () => {
        const unlocked = createReadDb();
        await getCategories(unlocked.db, 'playlist-1', 'live');
        expect(renderSql(unlocked.where.mock.calls[0][0])).not.toContain(
            '"locked"'
        );

        setParentalLockActive(true);
        const locked = createReadDb();
        await getCategories(locked.db, 'playlist-1', 'live');
        expect(renderSql(locked.where.mock.calls[0][0])).toContain(
            '"categories"."locked" = ?'
        );
    });

    it('never filters the management read, which lists locked rows by design', async () => {
        setParentalLockActive(true);
        const { db, where } = createReadDb();
        await getAllCategories(db, 'playlist-1', 'movies');
        expect(renderSql(where.mock.calls[0][0])).not.toContain('"locked"');
    });

    it('stamps locked from the caller-supplied provider ids on insert', async () => {
        const { db, values } = createDbMock(0);

        await saveCategories(
            db,
            'playlist-1',
            [
                { category_id: '1', category_name: 'Kids' },
                { category_id: '2', category_name: 'Adult' },
            ],
            'live',
            undefined,
            [2]
        );

        expect(values).toHaveBeenCalledWith([
            expect.objectContaining({ xtreamId: 1, locked: false }),
            expect.objectContaining({ xtreamId: 2, locked: true }),
        ]);
    });

    function lockIndexDb() {
        const run = jest.fn();
        const where = jest.fn().mockReturnValue({ run });
        const set = jest.fn().mockReturnValue({ where });
        const update = jest.fn().mockReturnValue({ set });
        const transaction = jest.fn((callback: () => void) => callback());
        return {
            db: { update, transaction } as unknown as AppDatabase,
            run,
            set,
            transaction,
            where,
        };
    }

    it('re-stamps one playlist/type in one transaction: clears everything, then locks the listed ids', async () => {
        const { db, run, set, transaction, where } = lockIndexDb();

        await setCategoryLocks(db, 'playlist-1', 'live', [5, 5, 7, 1.5]);

        expect(transaction).toHaveBeenCalledTimes(1);
        expect(run).toHaveBeenCalledTimes(2);
        expect(set).toHaveBeenNthCalledWith(1, { locked: false });
        expect(set).toHaveBeenNthCalledWith(2, { locked: true });
        const lockScope = new SQLiteSyncDialect().sqlToQuery(
            where.mock.calls[1][0]
        );
        expect(lockScope.sql).toContain('"categories"."xtream_id" in (?, ?)');
        expect(lockScope.params).toEqual(['playlist-1', 'live', 5, 7]);
    });

    it('only clears when no id is locked', async () => {
        const { db, set } = lockIndexDb();

        await setCategoryLocks(db, 'playlist-1', 'series', []);

        expect(set).toHaveBeenCalledTimes(1);
        expect(set).toHaveBeenCalledWith({ locked: false });
    });
});

describe('setCategoryLocks atomicity', () => {
    it('runs both statements inside the transaction callback', async () => {
        const order: string[] = [];
        const run = jest.fn(() => order.push('run'));
        const where = jest.fn().mockReturnValue({ run });
        const set = jest.fn().mockReturnValue({ where });
        const update = jest.fn().mockReturnValue({ set });
        const transaction = jest.fn((callback: () => void) => {
            order.push('begin');
            callback();
            order.push('commit');
        });
        const db = { update, transaction } as unknown as AppDatabase;

        await setCategoryLocks(db, 'playlist-1', 'live', [5]);

        expect(order).toEqual(['begin', 'run', 'run', 'commit']);
    });
});
