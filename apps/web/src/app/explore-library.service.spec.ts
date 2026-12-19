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
});
