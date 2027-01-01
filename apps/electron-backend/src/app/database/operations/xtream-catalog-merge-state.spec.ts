import type { SQL } from 'drizzle-orm';
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import type { AppDatabase } from '../database.types';
import {
    armXtreamCatalogMerge,
    disarmXtreamCatalogMerge,
    isXtreamCatalogMergeArmed,
} from './xtream-catalog-merge-state';

function params(condition: SQL): unknown[] {
    return new SQLiteSyncDialect().sqlToQuery(condition).params;
}

describe('Xtream catalog merge marker', () => {
    it('arms one marker per content type and overwrites a marker left behind', () => {
        const written: { record: unknown; onConflict: unknown }[] = [];
        const db = {
            insert: () => ({
                values: (record: unknown) => ({
                    onConflictDoUpdate: ({ set }: { set: unknown }) => ({
                        run: () => written.push({ record, onConflict: set }),
                    }),
                }),
            }),
        } as unknown as Pick<AppDatabase, 'insert'>;

        armXtreamCatalogMerge(db, 'playlist-1', ['live', 'movie']);

        expect(written.map(({ record }) => record)).toEqual([
            expect.objectContaining({
                key: 'xtream-catalog-merge:playlist-1:live',
                value: 'armed',
            }),
            expect.objectContaining({
                key: 'xtream-catalog-merge:playlist-1:movie',
                value: 'armed',
            }),
        ]);
        for (const { record, onConflict } of written) {
            expect(onConflict).toBe(record);
        }
    });

    it('drops the markers of the listed types in one statement', () => {
        const run = jest.fn();
        const where = jest.fn<{ run: jest.Mock }, [SQL]>(() => ({ run }));
        const db = {
            delete: jest.fn(() => ({ where })),
        } as unknown as Pick<AppDatabase, 'delete'>;

        disarmXtreamCatalogMerge(db, 'playlist-1', []);
        expect(db.delete).not.toHaveBeenCalled();

        disarmXtreamCatalogMerge(db, 'playlist-1', ['movie', 'series']);
        expect(run).toHaveBeenCalledTimes(1);
        expect(params(where.mock.calls[0][0])).toEqual([
            'xtream-catalog-merge:playlist-1:movie',
            'xtream-catalog-merge:playlist-1:series',
        ]);
    });

    it.each([
        [{ value: 'armed' }, true],
        [{ value: 'idle' }, false],
        [undefined, false],
    ])('reads %p as armed: %p', (row, armed) => {
        const where = jest.fn<{ get: () => unknown }, [SQL]>(() => ({
            get: () => row,
        }));
        const db = {
            select: () => ({ from: () => ({ where }) }),
        } as unknown as Pick<AppDatabase, 'select'>;

        expect(isXtreamCatalogMergeArmed(db, 'playlist-1', 'series')).toBe(
            armed
        );
        expect(params(where.mock.calls[0][0])).toEqual([
            'xtream-catalog-merge:playlist-1:series',
        ]);
    });
});
