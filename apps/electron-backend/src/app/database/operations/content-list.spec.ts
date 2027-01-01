import type { AppDatabase } from '../database.types';
import { buildContentListQuery, getContentHead } from './content-list';

const KILL_SWITCH = 'IPTVNATOR_DISABLE_SOURCE_FIRST_CATALOG_READ';
const TYPES = ['live', 'movie', 'series'] as const;

function createListDb() {
    const orderBy = jest.fn<string, unknown[]>(() => 'ordered');
    const where = jest.fn(() => ({ orderBy }));
    const crossJoin = jest.fn(() => ({ where }));
    const innerJoin = jest.fn(() => ({ where }));
    const from = jest.fn(() => ({ crossJoin, innerJoin }));
    const db = { select: jest.fn(() => ({ from })) } as unknown as AppDatabase;

    return { crossJoin, db, innerJoin, orderBy };
}

describe('catalog list query', () => {
    afterEach(() => {
        delete process.env[KILL_SWITCH];
    });

    it.each(TYPES)(
        'starts the %s read from the categories of the source',
        (type) => {
            const { crossJoin, db, innerJoin, orderBy } = createListDb();

            expect(buildContentListQuery(db, 'playlist-1', type)).toBe(
                'ordered'
            );
            expect(crossJoin).toHaveBeenCalledTimes(1);
            expect(innerJoin).not.toHaveBeenCalled();
            // Every read names its tiebreaker: live the row behind an equal
            // position, movies and series the one the index walk supplied.
            expect(orderBy.mock.calls[0]).toHaveLength(2);
        }
    );

    it.each(TYPES)(
        'keeps the type-first %s read behind the kill switch',
        (type) => {
            process.env[KILL_SWITCH] = '1';
            const { crossJoin, db, innerJoin, orderBy } = createListDb();

            expect(buildContentListQuery(db, 'playlist-1', type)).toBe(
                'ordered'
            );
            expect(innerJoin).toHaveBeenCalledTimes(1);
            expect(crossJoin).not.toHaveBeenCalled();
            expect(orderBy.mock.calls[0]).toHaveLength(type === 'live' ? 2 : 1);
        }
    );
});

/** A database that answers the import status, then records the page read. */
function createHeadDb(status: string | undefined) {
    const limit = jest.fn<Promise<unknown[]>, [number]>(async () => [
        { id: 1 },
    ]);
    const orderBy = jest.fn<{ limit: typeof limit }, unknown[]>(() => ({
        limit,
    }));
    const where = jest.fn(() => ({
        get: () => (status === undefined ? undefined : { value: status }),
        orderBy,
    }));
    const crossJoin = jest.fn(() => ({ where }));
    const from = jest.fn(() => ({ crossJoin, where }));
    const db = { select: jest.fn(() => ({ from })) } as unknown as AppDatabase;

    return { crossJoin, db, limit, orderBy, select: db.select as jest.Mock };
}

describe('catalog first page query', () => {
    it.each(['movie', 'series'])(
        'reads one screen of a completed %s list from the categories of the source',
        async (type) => {
            const { crossJoin, db, limit, orderBy } = createHeadDb('completed');

            await expect(
                getContentHead(db, 'playlist-1', type, 50.9)
            ).resolves.toEqual([{ id: 1 }]);
            expect(crossJoin).toHaveBeenCalledTimes(1);
            // The catalog date, then the provider's order and the row ID.
            expect(orderBy.mock.calls[0]).toHaveLength(3);
            expect(limit).toHaveBeenCalledWith(50);
        }
    );

    it.each([undefined, 'idle', 'in_progress', 'failed'])(
        'answers nothing while the import status is %s',
        async (status) => {
            const { crossJoin, db } = createHeadDb(status);

            await expect(
                getContentHead(db, 'playlist-1', 'movie', 50)
            ).resolves.toEqual([]);
            expect(crossJoin).not.toHaveBeenCalled();
        }
    );

    it.each<[string, number]>([
        ['live', 50],
        ['movies', 50],
        ['movie', 0],
        ['movie', -3],
        ['movie', 201],
        ['movie', Number.NaN],
    ])(
        'answers nothing for %s and a limit of %s without a read',
        async (type, limit) => {
            const { db, select } = createHeadDb('completed');

            await expect(
                getContentHead(db, 'playlist-1', type, limit)
            ).resolves.toEqual([]);
            expect(select).not.toHaveBeenCalled();
        }
    );
});
