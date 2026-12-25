import type { AppDatabase } from '../database.types';
import { buildContentListQuery } from './content-list';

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
