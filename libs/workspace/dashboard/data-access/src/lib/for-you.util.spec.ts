import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import type { RecommendationCandidate } from './dashboard-recommendations.util';
import { ForYouSeed, buildForYouView, pickForYouSeeds } from './for-you.util';

const seed = (
    title: string,
    origin: ForYouSeed['origin'] = 'watched'
): ForYouSeed => ({
    key: `movie:${title.toLowerCase()}`,
    title,
    origin,
    type: 'movie',
    posterUrl: null,
    item: { title, type: 'movie' },
});

const candidate = (tmdbId: number, title: string): RecommendationCandidate => ({
    tmdbId,
    mediaType: 'movie',
    title,
    originalTitle: null,
    year: 2031,
    posterUrl: null,
    rating: null,
    contributors: [{ title: 'unused', identity: null, matchToken: '' }],
});

const match = (queryTitle: string, xtreamId: number): CatalogTitleMatch => ({
    queryTitle,
    playlistId: 'pl-1',
    playlistName: 'Demo Portal',
    categoryId: 7,
    xtreamId,
    type: 'movie',
    trailingYear: null,
});

describe('pickForYouSeeds', () => {
    const watched = ['A', 'B', 'C', 'D'].map((title) => seed(title));
    const favorites = ['B', 'X', 'Y', 'Z'].map((title) =>
        seed(title, 'favorite')
    );

    it('keeps places for favorites that were not watched recently', () => {
        const picked = pickForYouSeeds(watched, favorites, new Set(), 4, 2);
        expect(picked.map((entry) => entry.title)).toEqual([
            'A',
            'B',
            'X',
            'Y',
        ]);
    });

    it('fills the places favorites do not need with watched titles', () => {
        const picked = pickForYouSeeds(watched, [], new Set(), 3, 2);
        expect(picked.map((entry) => entry.title)).toEqual(['A', 'B', 'C']);
    });

    it('skips a muted title and takes the next one instead', () => {
        const picked = pickForYouSeeds(
            watched,
            [],
            new Set([seed('A').key]),
            2,
            2
        );
        expect(picked.map((entry) => entry.title)).toEqual(['B', 'C']);
    });
});

describe('buildForYouView', () => {
    const seeds = [seed('A'), seed('B')];
    const titles = ['One', 'Two', 'Three', 'Four', 'Five'];
    const candidates = titles.map((title, index) =>
        candidate(index + 1, title)
    );
    const matches = titles.map((title, index) => match(title, index + 1));
    const both = [seeds[0].key, seeds[1].key];
    const seedKeysByCard = new Map<string, readonly string[]>([
        ['movie:1', [seeds[0].key]],
        ['movie:2', both],
        ['movie:3', both],
        ['movie:4', both],
        ['movie:5', [seeds[1].key]],
    ]);
    const input = {
        seeds,
        candidates,
        matches,
        seedKeysByCard,
        dismissed: new Set<string>(),
    };

    it('leads with the cards several seeds recommend', () => {
        const view = buildForYouView(input);
        expect(view.top.map((card) => card.title)).toEqual([
            'Two',
            'Three',
            'Four',
        ]);
        expect(view.top[0].seedTitles).toEqual(['A', 'B']);
        expect(
            view.groups.map((group) => [
                group.seed.title,
                group.cards.map((card) => card.title),
            ])
        ).toEqual([
            ['A', ['One']],
            ['B', ['Five']],
        ]);
        expect(view.total).toBe(5);
    });

    it('keeps too few shared cards under their first seed', () => {
        const view = buildForYouView({
            ...input,
            dismissed: new Set(['movie:2']),
        });
        expect(view.top).toEqual([]);
        expect(view.groups[0].cards.map((card) => card.title)).toEqual([
            'One',
            'Three',
            'Four',
        ]);
        expect(view.total).toBe(4);
    });

    it('drops the cards only a switched-off seed recommends', () => {
        const view = buildForYouView({ ...input, seeds: [seeds[1]] });
        expect(view.top).toEqual([]);
        expect(view.groups).toHaveLength(1);
        expect(view.groups[0].cards.map((card) => card.title)).toEqual([
            'Two',
            'Three',
            'Four',
            'Five',
        ]);
    });

    it('leaves out a recommendation with no catalog match', () => {
        const view = buildForYouView({ ...input, matches: matches.slice(1) });
        expect(view.groups.map((group) => group.seed.title)).toEqual(['B']);
    });
});
