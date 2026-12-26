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
    it('preserves the exact fallback for other scripts and limits expansion', () => {
        expect(buildFoldedLatinPrefixPatterns(['\u043c\u0430'])).toBeNull();
        expect(buildFoldedLatinPrefixPatterns(['\u1ea5c'])).toBeNull();
        expect(buildFoldedLatinPrefixPatterns(['abc'])).toBeNull();
        expect(
            buildFoldedLatinPrefixPatterns(['uu'])!.length
        ).toBeLessThanOrEqual(64);
    });
});
