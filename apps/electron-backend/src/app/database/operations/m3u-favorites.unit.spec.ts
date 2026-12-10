import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';
import { mutateM3uFavorites } from './m3u-favorites.operations';

const url = 'https://streams.example.test/a';
const neighbor = 'https://streams.example.test/b';

function fixture(row: { type: string; favorites: string | null } | undefined) {
    const get = jest.fn(() => row);
    const select = jest.fn(() => ({
        from: () => ({ where: () => ({ get }) }),
    }));
    const run = jest.fn();
    const set = jest.fn(() => ({ where: () => ({ run }) }));
    const update = jest.fn(() => ({ set }));
    const tx = { select, update };
    const transaction = jest.fn((work: (value: typeof tx) => unknown) =>
        work(tx)
    );
    return {
        db: { transaction } as unknown as AppDatabase,
        transaction,
        select,
        update,
        set,
        run,
    };
}

it('reads membership and updates only favorites within the transaction', () => {
    const f = fixture({
        type: 'm3u-file',
        favorites: JSON.stringify([neighbor, 'legacy', url]),
    });
    expect(
        mutateM3uFavorites(f.db, 'synthetic', {
            kind: 'add',
            url,
            channelId: 'legacy',
        })
    ).toEqual({ _id: 'synthetic', favorites: [neighbor, url] });
    expect(f.transaction).toHaveBeenCalledTimes(1);
    expect(f.select).toHaveBeenCalledWith({
        type: schema.playlists.type,
        favorites: schema.playlists.favorites,
    });
    expect(f.update).toHaveBeenCalledWith(schema.playlists);
    expect(f.set).toHaveBeenCalledWith({
        favorites: JSON.stringify([neighbor, url]),
    });
    expect(f.run).toHaveBeenCalledTimes(1);
});

it('does not issue an UPDATE when membership is unchanged', () => {
    const f = fixture({ type: 'm3u-url', favorites: JSON.stringify([url]) });
    expect(
        mutateM3uFavorites(f.db, 'synthetic', { kind: 'add', url }).favorites
    ).toEqual([url]);
    expect(f.update).not.toHaveBeenCalled();
});

it.each([null, 'null', 'bad json'])(
    'recovers empty/legacy JSON state: %j',
    (favorites) => {
        const f = fixture({ type: 'm3u-text', favorites });
        expect(
            mutateM3uFavorites(f.db, 'synthetic', { kind: 'add', url })
                .favorites
        ).toEqual([url]);
        expect(f.run).toHaveBeenCalledTimes(1);
    }
);

it.each([
    [undefined, 'M3U source no longer exists'],
    [{ type: 'xtream', favorites: '[]' }, 'Source is not M3U'],
    [{ type: 'm3u-url', favorites: '{}' }, 'Invalid M3U favorite state'],
] as const)('rejects missing, non-M3U or malformed rows', (row, message) => {
    const f = fixture(row);
    expect(() =>
        mutateM3uFavorites(f.db, 'synthetic', { kind: 'add', url })
    ).toThrow(message);
    expect(f.update).not.toHaveBeenCalled();
});

it('rejects invalid identity or intent before starting a transaction', () => {
    const f = fixture(undefined);
    expect(() => mutateM3uFavorites(f.db, '', { kind: 'add', url })).toThrow(
        'Invalid M3U source'
    );
    expect(() =>
        mutateM3uFavorites(f.db, 'synthetic', { kind: 'add', url: '' })
    ).toThrow('Invalid M3U favorite mutation');
    expect(f.transaction).not.toHaveBeenCalled();
});

it('propagates synchronous SQL failures instead of returning successful membership', () => {
    const f = fixture({ type: 'm3u-file', favorites: '[]' });
    f.run.mockImplementation(() => {
        throw new Error('synthetic write failure');
    });
    expect(() =>
        mutateM3uFavorites(f.db, 'synthetic', { kind: 'add', url })
    ).toThrow('synthetic write failure');
});
