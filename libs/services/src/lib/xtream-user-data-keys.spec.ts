import {
    XTREAM_RESTORE_RECEIPTS,
    XTREAM_USER_DATA_KEYS,
    writeXtreamUserDataMap,
} from './xtream-user-data-keys';

function memory(initial: Record<string, unknown>) {
    const values = new Map<string, string>([
        [XTREAM_USER_DATA_KEYS.favorites, JSON.stringify(initial)],
    ]);
    return {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => void values.set(key, value),
        read: () =>
            JSON.parse(values.get(XTREAM_USER_DATA_KEYS.favorites) ?? '{}'),
    };
}

describe('writeXtreamUserDataMap', () => {
    it('keeps receipts it cannot read as they are', () => {
        const receipts = { p1: 'broken', p2: { id: 'r', keys: 'nope' } };
        const storage = memory({
            p1: ['movie:1'],
            [XTREAM_RESTORE_RECEIPTS]: receipts,
        });

        writeXtreamUserDataMap(storage, XTREAM_USER_DATA_KEYS.favorites, {
            p1: [],
        });

        expect(storage.read()).toEqual({
            p1: [],
            [XTREAM_RESTORE_RECEIPTS]: receipts,
        });
    });

    it('drops removed favorites from the archive-owned keys', () => {
        const storage = memory({
            p1: ['movie:1', 'movie:2'],
            [XTREAM_RESTORE_RECEIPTS]: {
                p1: { id: 'r', keys: ['movie:1', 'movie:2'] },
            },
        });

        writeXtreamUserDataMap(storage, XTREAM_USER_DATA_KEYS.favorites, {
            p1: ['movie:2'],
        });

        expect(storage.read()[XTREAM_RESTORE_RECEIPTS].p1.keys).toEqual([
            'movie:2',
        ]);
    });

    it('carries explicit edits into an unconfirmed server target', () => {
        const storage = memory({
            p1: ['movie:1', 'movie:2'],
            [XTREAM_RESTORE_RECEIPTS]: {
                p1: { id: 'r', keys: [], serverList: ['movie:1', 'movie:2'] },
            },
        });

        writeXtreamUserDataMap(storage, XTREAM_USER_DATA_KEYS.favorites, {
            p1: ['movie:2'],
        });
        expect(storage.read()[XTREAM_RESTORE_RECEIPTS].p1.serverList).toEqual([
            'movie:2',
        ]);

        writeXtreamUserDataMap(
            storage,
            XTREAM_USER_DATA_KEYS.favorites,
            { p1: [] },
            { userEdit: false }
        );
        expect(storage.read()[XTREAM_RESTORE_RECEIPTS].p1.serverList).toEqual([
            'movie:2',
        ]);
    });
});
