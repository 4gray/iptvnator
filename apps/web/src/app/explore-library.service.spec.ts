import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ParentalLockService } from '@iptvnator/services';
import { type ExploreStartPoint } from '@iptvnator/shared/tmdb-runtime';
import {
    UnifiedFavoritesDataService,
    UnifiedRecentDataService,
} from '@iptvnator/portal/shared/data-access';
import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import {
    ExploreLibraryService,
    resolveExploreStartPoints,
    toExploreKnownTitles,
} from './explore-library.service';

// Synthetic sources and titles only.
const item = (
    uid: string,
    extra: Partial<UnifiedCollectionItem> = {}
): UnifiedCollectionItem => ({
    uid,
    name: 'Northern Route',
    contentType: 'movie',
    sourceType: 'xtream',
    playlistId: 'p1',
    playlistName: 'Lighthouse TV',
    xtreamId: 44,
    categoryId: 3,
    ...extra,
});

describe('toExploreKnownTitles', () => {
    it('keeps movies and series once each and never the stored TMDB id', () => {
        const known = toExploreKnownTitles([
            item('a', {
                viewedAt: '2026-02-01T10:00:00Z',
                posterUrl: 'https://img.example.test/a.jpg',
                xtreamIdentity: { tmdbId: 7, releaseYear: 2019 },
            }),
            item('a'),
            item('b', { contentType: 'live' }),
            item('c', { name: ' ' }),
        ]);
        expect(known).toEqual([
            {
                uid: 'a',
                sourceType: 'xtream',
                type: 'movie',
                title: 'Northern Route',
                playlistId: 'p1',
                playlistName: 'Lighthouse TV',
                imageUrl: 'https://img.example.test/a.jpg',
                year: 2019,
                viewedAt: '2026-02-01T10:00:00Z',
            },
        ]);
    });
});

describe('ExploreLibraryService', () => {
    it('knows only titles that can be opened, history before favorites', async () => {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: UnifiedRecentDataService,
                    useValue: {
                        getRecentItems: jest.fn().mockResolvedValue([
                            item('seen', { viewedAt: '2026-02-01T10:00:00Z' }),
                            // No detail route can be formed for an M3U entry.
                            item('m3u', { sourceType: 'm3u' }),
                        ]),
                    },
                },
                {
                    provide: UnifiedFavoritesDataService,
                    useValue: {
                        getFavorites: jest
                            .fn()
                            .mockRejectedValue(new Error('unreadable')),
                    },
                },
            ],
        });
        const service = TestBed.inject(ExploreLibraryService);
        const known = await service.load();
        expect(known.map((title) => title.uid)).toEqual(['seen']);
        expect(service.target('seen')?.link.join('/')).toContain('p1');
        expect(service.target('m3u')).toBeNull();
    });

    it('leaves out titles the parental lock withholds', async () => {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: UnifiedRecentDataService,
                    useValue: {
                        getRecentItems: jest
                            .fn()
                            .mockResolvedValue([
                                item('open', { categoryId: 1 }),
                                item('locked', { categoryId: 9 }),
                            ]),
                    },
                },
                {
                    provide: UnifiedFavoritesDataService,
                    useValue: { getFavorites: jest.fn().mockResolvedValue([]) },
                },
                {
                    provide: ParentalLockService,
                    useValue: {
                        isXtreamCategoryLocked: (
                            _: string,
                            __: string,
                            id: number
                        ) => id === 9,
                        isStalkerCategoryLocked: () => false,
                    },
                },
            ],
        });
        const known = await TestBed.inject(ExploreLibraryService).load();
        expect(known.map((title) => title.uid)).toEqual(['open']);
    });

    it('loads again after the lock changes, withholding relocked titles', async () => {
        const version = signal(0);
        let locked = false;
        const getRecentItems = jest
            .fn()
            .mockResolvedValue([
                item('open', { categoryId: 1 }),
                item('kids', { categoryId: 9 }),
            ]);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: UnifiedRecentDataService,
                    useValue: { getRecentItems },
                },
                {
                    provide: UnifiedFavoritesDataService,
                    useValue: { getFavorites: jest.fn().mockResolvedValue([]) },
                },
                {
                    provide: ParentalLockService,
                    useValue: {
                        version,
                        isXtreamCategoryLocked: (
                            _: string,
                            __: string,
                            id: number
                        ) => locked && id === 9,
                        isStalkerCategoryLocked: () => false,
                    },
                },
            ],
        });
        const service = TestBed.inject(ExploreLibraryService);
        const uids = async () =>
            (await service.current()).map((title) => title.uid);

        expect(await uids()).toEqual(['open', 'kids']);
        expect(await uids()).toEqual(['open', 'kids']);
        expect(getRecentItems).toHaveBeenCalledTimes(1);

        locked = true;
        version.set(1);
        expect(await uids()).toEqual(['open']);
        expect(getRecentItems).toHaveBeenCalledTimes(2);

        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        await uids();
        expect(getRecentItems).toHaveBeenCalledTimes(3);

        // Watching or favoriting something makes the snapshot stale.
        window.dispatchEvent(new Event('iptvnator-history-changed'));
        await uids();
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        await uids();
        expect(getRecentItems).toHaveBeenCalledTimes(5);
    });
});

describe('resolveExploreStartPoints', () => {
    const point = (key: string): ExploreStartPoint => ({
        key,
        kind: 'movie',
        title: key,
        year: null,
        imageUrl: null,
        sourceName: 'Harbour Portal',
    });

    it('stores misses as null, skips known keys and stops when enough resolve', async () => {
        const ids = signal<ReadonlyMap<string, number | null>>(
            new Map([['done', 7]])
        );
        const resolve = jest.fn(async (p: ExploreStartPoint) =>
            p.key === 'unknown'
                ? null
                : p.key === 'broken'
                  ? Promise.reject(new Error('offline'))
                  : 42
        );
        await resolveExploreStartPoints(
            ['done', 'unknown', 'broken', 'found', 'never'].map(point),
            ids,
            2,
            resolve
        );
        expect([...ids()]).toEqual([
            ['done', 7],
            ['unknown', null],
            ['broken', null],
            ['found', 42],
        ]);
        expect(resolve).toHaveBeenCalledTimes(3);
    });

    it('does not count ids resolved for other candidates', async () => {
        // Left over from another profile's history.
        const ids = signal<ReadonlyMap<string, number | null>>(
            new Map([
                ['old-a', 1],
                ['old-b', 2],
            ])
        );
        const resolve = jest.fn(async () => 42);
        await resolveExploreStartPoints(
            ['new-a', 'new-b', 'new-c'].map(point),
            ids,
            2,
            resolve
        );
        expect(ids().get('new-a')).toBe(42);
        expect(ids().get('new-b')).toBe(42);
        expect(ids().has('new-c')).toBe(false);
    });
});
