import type { XtreamPendingRestoreState } from '@iptvnator/shared/interfaces';
import { PwaXtreamRestoreProgress } from './pwa-xtream-restore-progress';
import type { UserDataStorage } from './user-data-storage';
import {
    XTREAM_RESTORE_RECEIPTS,
    XTREAM_USER_DATA_KEYS,
} from './xtream-user-data-keys';

const state: XtreamPendingRestoreState = {
    favoritesRestoreId: 'backup',
    favorites: [{ xtreamId: 5, contentType: 'movie' }],
    recentlyViewed: [],
    playbackPositions: [],
    hiddenCategories: [],
};

function memory(flushed?: () => Promise<boolean>): UserDataStorage & {
    values: Map<string, string>;
} {
    const values = new Map<string, string>();
    return {
        values,
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => void values.set(key, value),
        removeItem: (key) => void values.delete(key),
        ...(flushed ? { flushed } : {}),
    };
}

const read = (
    storage: UserDataStorage,
    name: keyof typeof XTREAM_USER_DATA_KEYS
) => JSON.parse(storage.getItem(XTREAM_USER_DATA_KEYS[name]) ?? '{}');

function writeAll(progress: PwaXtreamRestoreProgress): void {
    progress.writeList('favorites', ['movie:5']);
    progress.writeList('recentItems', []);
    progress.writeList('playbackPositions', []);
}

describe('PwaXtreamRestoreProgress', () => {
    it('confirms every list with the server and drops the targets', async () => {
        const storage = memory(async () => true);
        writeAll(new PwaXtreamRestoreProgress(storage, 'p1', state));

        await new PwaXtreamRestoreProgress(
            storage,
            'p1',
            state
        ).confirmServer();

        const favorites = read(storage, 'favorites');
        expect(favorites.p1).toEqual(['movie:5']);
        expect(favorites[XTREAM_RESTORE_RECEIPTS].p1).toEqual({
            id: 'backup',
            keys: ['movie:5'],
        });
        expect(
            new PwaXtreamRestoreProgress(storage, 'p1', state).serverListFor(
                'recentItems'
            )
        ).toBeUndefined();
    });

    it('keeps a confirmed list as it is on a later write', async () => {
        const storage = memory(async () => true);
        const progress = new PwaXtreamRestoreProgress(storage, 'p1', state);
        writeAll(progress);
        await progress.confirmServer();

        progress.writeList('favorites', ['movie:9']);
        await progress.confirmServer();

        expect(read(storage, 'favorites').p1).toEqual(['movie:5']);
    });

    it('waits when the server did not take the lists', async () => {
        const storage = memory(async () => false);
        writeAll(new PwaXtreamRestoreProgress(storage, 'p1', state));

        await expect(
            new PwaXtreamRestoreProgress(storage, 'p1', state).confirmServer()
        ).rejects.toThrow('the restore waits');
    });

    it('refuses to confirm when a receipt is missing', async () => {
        const storage = memory(async () => true);
        new PwaXtreamRestoreProgress(storage, 'p1', state).writeList(
            'favorites',
            ['movie:5']
        );

        await expect(
            new PwaXtreamRestoreProgress(storage, 'p1', state).confirmServer()
        ).rejects.toThrow('its progress is missing');
    });

    it('refuses to confirm when a list changed elsewhere', async () => {
        const storage = memory(async () => true);
        writeAll(new PwaXtreamRestoreProgress(storage, 'p1', state));
        const favorites = read(storage, 'favorites');
        storage.setItem(
            XTREAM_USER_DATA_KEYS.favorites,
            JSON.stringify({ ...favorites, p1: [] })
        );

        await expect(
            new PwaXtreamRestoreProgress(storage, 'p1', state).confirmServer()
        ).rejects.toThrow('it runs again');
    });

    it('reports unreadable lists and targets', () => {
        const storage = memory();
        const progress = new PwaXtreamRestoreProgress(storage, 'p1', state);
        storage.setItem(XTREAM_USER_DATA_KEYS.recentItems, '{broken');
        expect(() => progress.hasApplied('recentItems')).toThrow(
            'xtream-recent-items are unreadable'
        );

        storage.setItem(
            XTREAM_USER_DATA_KEYS.recentItems,
            JSON.stringify({
                [XTREAM_RESTORE_RECEIPTS]: {
                    p1: { id: 'backup', serverList: 'nope' },
                },
            })
        );
        expect(() => progress.hasApplied('recentItems')).toThrow(
            'server restore target is unreadable'
        );
    });
    it('rejects a favorites receipt with unreadable keys', () => {
        const storage = memory();
        storage.setItem(
            XTREAM_USER_DATA_KEYS.favorites,
            JSON.stringify({
                [XTREAM_RESTORE_RECEIPTS]: { p1: { id: 'backup', keys: [1] } },
            })
        );
        expect(() =>
            new PwaXtreamRestoreProgress(storage, 'p1', state).hasApplied(
                'favorites'
            )
        ).toThrow('favorites restore receipt is unreadable');
    });

    it('keeps snapshots only for untouched imported favorites', () => {
        const storage = memory();
        const progress = new PwaXtreamRestoreProgress(storage, 'p1', state);
        const incoming = {
            'movie:5': { title: 'Kept' },
            'movie:6': { title: 'Other' },
        } as never;
        expect(progress.pendingSnapshots(incoming)).toEqual({
            'movie:6': { title: 'Other' },
        });

        progress.writeList('favorites', ['movie:5']);
        expect(Object.keys(progress.pendingSnapshots(incoming))).toEqual([
            'movie:5',
            'movie:6',
        ]);
    });

    it('exports pending lists until each one is applied', () => {
        const storage = memory();
        const progress = new PwaXtreamRestoreProgress(storage, 'p1', {
            ...state,
            favorites: [
                { xtreamId: 5, contentType: 'movie', addedAt: 'pending' },
            ],
        } as XtreamPendingRestoreState);
        const entry = {
            playlistId: 'p1',
            userState: {
                favorites: [
                    { xtreamId: 5, contentType: 'movie', addedAt: 'local' },
                    { xtreamId: 8, contentType: 'series' },
                ],
                recentlyViewed: [{ xtreamId: 8, contentType: 'series' }],
                playbackPositions: [{ xtreamId: 8 }],
                collectionItems: [
                    { type: 'series', xtream_id: 8 },
                    { type: 'live', xtream_id: 1 },
                ],
            },
        } as never;

        const before = progress.exportInto(entry).userState;
        expect(before.favorites).toEqual([
            { xtreamId: 5, contentType: 'movie', addedAt: 'pending' },
        ]);
        expect(before.recentlyViewed).toEqual([]);
        expect(before.playbackPositions).toEqual([]);
        expect(before.collectionItems).toBeUndefined();

        progress.writeList('favorites', ['movie:5', 'series:8']);
        progress.writeList('recentItems', []);
        progress.writeList('playbackPositions', []);
        const after = progress.exportInto(entry).userState;
        expect(after.favorites).toEqual([
            { xtreamId: 5, contentType: 'movie', addedAt: 'pending' },
            { xtreamId: 8, contentType: 'series' },
        ]);
        expect(after.playbackPositions).toEqual([{ xtreamId: 8 }]);
        expect(after.collectionItems).toEqual([
            { type: 'series', xtream_id: 8 },
        ]);
    });
});
