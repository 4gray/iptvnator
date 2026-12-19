import { TestBed } from '@angular/core/testing';
import {
    UnifiedFavoritesDataService,
    UnifiedRecentDataService,
} from '@iptvnator/portal/shared/data-access';
import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import {
    ExploreLibraryService,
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
});
