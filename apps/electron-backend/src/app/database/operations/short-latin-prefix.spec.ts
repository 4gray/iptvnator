import { buildFoldedLatinPrefixPatterns } from './short-latin-prefix';

describe('bounded accent prefix expansion', () => {
    it.each([
        ['ec', '\u00e9c'],
        ['ec', 'e\u00e7'],
        ['ec', 'E\u0301C'],
        ['e', '\u00e9'],
    ])('uses identical indexed arms for %s and %s', (left, right) => {
        expect(buildFoldedLatinPrefixPatterns([left])).toEqual(
            buildFoldedLatinPrefixPatterns([right])
        );
    });
    it('preserves the fallback for empty, ambiguous and unsupported prefixes', () => {
        expect(buildFoldedLatinPrefixPatterns([])).toBeNull();
        expect(buildFoldedLatinPrefixPatterns(['ab', 'ac'])).toBeNull();
        expect(buildFoldedLatinPrefixPatterns(['e\u0301\u0301'])).toBeNull();
        expect(buildFoldedLatinPrefixPatterns(['\u043c\u0430'])).toBeNull();
        expect(buildFoldedLatinPrefixPatterns(['\u1ea5c'])).toBeNull();
        expect(buildFoldedLatinPrefixPatterns(['abc'])).toBeNull();
    });
    it('bounds every first-letter or digit group to 64 disjoint seeks', () => {
        for (const key of 'abcdefghijklmnopqrstuvwxyz0123456789') {
            for (const prefix of [key, key + key]) {
                const patterns = buildFoldedLatinPrefixPatterns([prefix])!;
                expect(patterns.length).toBeGreaterThan(0);
                expect(patterns.length).toBeLessThanOrEqual(64);
                expect(new Set(patterns).size).toBe(patterns.length);
            }
        }
    });
});
