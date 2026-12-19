import {
    EXPLORE_TRAIL_LIMIT,
    nextExploreTrail,
    parseExploreTrail,
} from './explore-trail';

describe('Explore trail', () => {
    it('keeps only valid, distinct node keys', () => {
        expect(
            parseExploreTrail('movie:1, person:2,bogus,tv:0,movie:1,tv:3')
        ).toEqual(['movie:1', 'person:2', 'tv:3']);
        expect(parseExploreTrail(null)).toEqual([]);
    });

    it('appends a new node and cuts back to a visited one', () => {
        const trail = ['movie:1', 'person:2', 'tv:3'];
        expect(nextExploreTrail(trail, 'person:4')).toEqual([
            ...trail,
            'person:4',
        ]);
        expect(nextExploreTrail(trail, 'person:2')).toEqual([
            'movie:1',
            'person:2',
        ]);
    });

    it('drops the oldest steps past the limit', () => {
        const long = Array.from(
            { length: EXPLORE_TRAIL_LIMIT },
            (_, index) => `movie:${index + 1}`
        );
        const next = nextExploreTrail(long, 'person:99');
        expect(next).toHaveLength(EXPLORE_TRAIL_LIMIT);
        expect(next[0]).toBe('movie:2');
        expect(next[next.length - 1]).toBe('person:99');
    });
});
