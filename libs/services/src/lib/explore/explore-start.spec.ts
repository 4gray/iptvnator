import type { PortalRecentItem } from '@iptvnator/shared/interfaces';
import { buildExploreHistoryItems } from './explore-start';

const recent = (patch: Partial<PortalRecentItem>): PortalRecentItem => ({
    id: 1,
    title: 'Northern Static',
    type: 'movie',
    playlist_id: 'p1',
    category_id: 1,
    xtream_id: 1,
    viewed_at: '2026-12-01T10:00:00Z',
    ...patch,
});

describe('buildExploreHistoryItems', () => {
    it('keeps movies and series, one card per title, newest first', () => {
        const items = buildExploreHistoryItems([
            recent({ title: 'Northern Static (2024)', tmdb_id: 9001 }),
            recent({ title: 'Kino One', type: 'live' }),
            recent({ title: 'Northern Static', playlist_id: 'p2' }),
            recent({
                title: 'Paper Lanterns',
                type: 'series',
                release_year: 2023,
                poster_url: ' https://img.example/p.jpg ',
            }),
            recent({ title: '  ' }),
        ]);
        expect(items).toEqual([
            {
                id: 'movie:northern static',
                title: 'Northern Static (2024)',
                kind: 'movie',
                year: null,
                imageUrl: null,
                tmdbId: 9001,
            },
            {
                id: 'tv:paper lanterns',
                title: 'Paper Lanterns',
                kind: 'tv',
                year: '2023',
                imageUrl: 'https://img.example/p.jpg',
                tmdbId: null,
            },
        ]);
    });

    it('stops at the limit', () => {
        const many = Array.from({ length: 5 }, (_, index) =>
            recent({ title: `Signal Fire ${index + 1}` })
        );
        expect(buildExploreHistoryItems(many, 3)).toHaveLength(3);
    });
});
