import {
    appendExploreMenuSection,
    buildExploreQueryParams,
} from './explore-menu-entry';

describe('Explore entry (Settings → Labs)', () => {
    it('adds the Explore row only while the lab is on', () => {
        const sections = [{ items: [] }];
        expect(appendExploreMenuSection(sections, false)).toBe(sections);
        const withExplore = appendExploreMenuSection(sections, true);
        expect(withExplore).toHaveLength(2);
        expect(withExplore[1].items[0]).toMatchObject({
            id: 'explore',
            testId: 'vod-menu-explore',
        });
    });

    it('hands over the TMDB id, or the title and year without one', () => {
        expect(
            buildExploreQueryParams({
                tmdbId: 42,
                mediaType: 'movie',
                title: 'Northern Route',
                year: '2019',
            })
        ).toEqual({ node: 'movie:42', path: 'movie:42' });
        expect(
            buildExploreQueryParams({
                tmdbId: null,
                mediaType: 'tv',
                title: 'Polar Station',
                year: '2022',
            })
        ).toEqual({ kind: 'tv', title: 'Polar Station', year: '2022' });
    });
});
