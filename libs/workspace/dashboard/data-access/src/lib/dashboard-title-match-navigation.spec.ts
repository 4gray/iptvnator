import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import { getTitleMatchNavigation } from './dashboard-navigation.util';
import {
    buildRecommendationItems,
    type RecommendationCandidate,
} from './dashboard-recommendations.util';

const xtream: CatalogTitleMatch = {
    queryTitle: 'Heat',
    playlistId: 'pl-1',
    playlistName: 'First',
    categoryId: 7,
    xtreamId: 42,
    type: 'movie',
    trailingYear: null,
};

const stalker = (
    providerId: string,
    queryTitle: string,
    section: 'vod' | 'series' = 'vod'
): CatalogTitleMatch => ({
    queryTitle,
    playlistId: 'st-3',
    playlistName: 'Third',
    categoryId: 0,
    xtreamId: 0,
    type: 'movie',
    trailingYear: null,
    stalker: {
        section,
        providerId,
        categoryId: '9',
        item: { id: providerId, name: queryTitle },
    },
});

describe('getTitleMatchNavigation', () => {
    it('opens an Xtream match on its detail route', () => {
        expect(getTitleMatchNavigation(xtream)).toEqual({
            link: ['/workspace/xtreams', 'pl-1', 'vod', '7', '42'],
        });
        expect(
            getTitleMatchNavigation({ ...xtream, type: 'series' }).link
        ).toEqual(['/workspace/xtreams', 'pl-1', 'series', '7', '42']);
    });

    it('hands the row of a Stalker local copy to its category and returns to the dashboard', () => {
        const match = stalker('42', 'Heat');
        expect(getTitleMatchNavigation(match)).toEqual({
            link: ['/workspace', 'stalker', 'st-3', 'vod', '9'],
            state: {
                openStalkerItem: match.stalker?.item,
                stalkerReturnTo: '/workspace/dashboard',
            },
        });
        expect(
            getTitleMatchNavigation(stalker('5', 'Dark', 'series')).link
        ).toEqual(['/workspace', 'stalker', 'st-3', 'series', '9']);
    });
});

describe('buildRecommendationItems with Stalker rows', () => {
    const candidate = (tmdbId: number, title: string) =>
        ({
            tmdbId,
            mediaType: 'movie',
            title,
            originalTitle: null,
            year: null,
            contributors: [{ title: 'Seed' }],
        }) as unknown as RecommendationCandidate;

    it('keeps two Stalker titles of one portal apart', () => {
        const items = buildRecommendationItems(
            [candidate(1, 'Heat'), candidate(2, 'Ronin')],
            [stalker('42', 'Heat'), stalker('43', 'Ronin')],
            10
        );
        expect(items.map((item) => item.match.stalker?.providerId)).toEqual([
            '42',
            '43',
        ]);
    });

    it('keeps one portal id of two sections apart', () => {
        const items = buildRecommendationItems(
            [candidate(1, 'Heat'), candidate(2, 'Ronin')],
            [stalker('42', 'Heat'), stalker('42', 'Ronin', 'series')],
            10
        );
        expect(items).toHaveLength(2);
    });
});
