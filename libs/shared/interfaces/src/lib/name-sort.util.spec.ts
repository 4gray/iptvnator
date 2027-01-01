/**
 * @vitest-environment jsdom
 */
import {
    getNameSortModeLabelKey,
    persistNameSortMode,
    restoreNameSortMode,
    sortByName,
} from './name-sort.util';

describe('name sort', () => {
    const key = 'name-sort-spec';
    afterEach(() => localStorage.removeItem(key));

    it('restores only valid stored modes', () => {
        expect(restoreNameSortMode(key)).toBe('server');
        localStorage.setItem(key, 'date-desc');
        expect(restoreNameSortMode(key)).toBe('server');
        persistNameSortMode(key, 'name-desc');
        expect(restoreNameSortMode(key)).toBe('name-desc');
    });

    it('keeps source order for server and trims names in both directions', () => {
        const items = [' Sports ', undefined, null, ' 2 ', '10'].map(
            (name) => ({ name })
        );
        const names = (mode: 'name-asc' | 'name-desc') =>
            sortByName(items, mode, (item) => item.name).map((i) => i.name);

        expect(sortByName(items, 'server', (item) => item.name)).toBe(items);
        expect(names('name-asc')).toEqual([
            undefined,
            null,
            ' 2 ',
            '10',
            ' Sports ',
        ]);
        expect(names('name-desc')).toEqual([
            ' Sports ',
            '10',
            ' 2 ',
            undefined,
            null,
        ]);
    });

    it('keeps pinned items first in source order', () => {
        const items = ['Zulu', 'All', 'Alpha', 'Fav'];
        const pinned = (name: string) => name === 'All' || name === 'Fav';

        expect(sortByName(items, 'name-desc', (n) => n, pinned)).toEqual([
            'All',
            'Fav',
            'Zulu',
            'Alpha',
        ]);
    });

    it('names the source order with the caller key', () => {
        expect(getNameSortModeLabelKey('server')).toBe(
            'CHANNELS.SORT_SERVER_ORDER'
        );
        expect(
            getNameSortModeLabelKey('server', 'CHANNELS.SORT_PLAYLIST_ORDER')
        ).toBe('CHANNELS.SORT_PLAYLIST_ORDER');
        expect(getNameSortModeLabelKey('name-asc')).toBe(
            'WORKSPACE.SORT_NAME_ASC'
        );
    });

    it('falls back and skips writes where no localStorage exists', () => {
        const original = Object.getOwnPropertyDescriptor(
            globalThis,
            'localStorage'
        );
        Object.defineProperty(globalThis, 'localStorage', {
            configurable: true,
            value: undefined,
        });
        try {
            expect(() =>
                persistNameSortMode('name-sort-no-storage', 'name-asc')
            ).not.toThrow();
            expect(
                restoreNameSortMode('name-sort-no-storage', 'name-desc')
            ).toBe('name-desc');
        } finally {
            if (original) {
                Object.defineProperty(globalThis, 'localStorage', original);
            }
        }
    });
});
