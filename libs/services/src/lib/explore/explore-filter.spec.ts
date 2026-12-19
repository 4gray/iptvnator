import {
    countExploreFilters,
    filterExploreLinks,
    offeredExploreFilters,
} from './explore-filter';
import type { ExploreLink } from './explore-graph';

const link = (key: string): ExploreLink => ({
    relation: key.startsWith('person') ? 'cast' : 'similar',
    node: {
        key,
        kind: key.startsWith('person') ? 'person' : 'movie',
        tmdbId: 1,
        title: key,
        year: null,
        imageUrl: null,
    },
});

const links = [link('person:1'), link('movie:2'), link('movie:3')];
const available = new Set(['movie:2']);
const onAir = new Set<string>();

describe('Explore filters', () => {
    it('counts and filters links', () => {
        const counts = countExploreFilters(links, available, onAir);
        expect(counts).toEqual({
            all: 3,
            people: 1,
            titles: 2,
            available: 1,
            'on-air': 0,
        });
        expect(
            filterExploreLinks(links, 'available', available, onAir).map(
                (item) => item.node.key
            )
        ).toEqual(['movie:2']);
    });

    it('offers only filters that narrow the map', () => {
        const counts = countExploreFilters(links, available, onAir);
        expect(offeredExploreFilters(counts)).toEqual([
            'all',
            'people',
            'titles',
            'available',
        ]);
        const onlyPeople = countExploreFilters([links[0]], available, onAir);
        expect(offeredExploreFilters(onlyPeople)).toEqual([]);
    });
});
