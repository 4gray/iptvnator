import {
    normalizeLibraryPreferences,
    readLibraryPreferences,
    writeLibraryPreferences,
} from './library-preferences';

describe('library preferences', () => {
    beforeEach(() => localStorage.clear());

    it('falls back to the defaults for anything unknown', () => {
        expect(normalizeLibraryPreferences('nonsense')).toEqual({
            kind: 'movie',
            sort: 'new',
            languages: [],
            quality: null,
            sources: {},
        });
        expect(
            normalizeLibraryPreferences({
                kind: 'live',
                sort: 'random',
                languages: ['de', 7, 'NOT A CODE'],
                quality: '8K',
                sources: { a: true, b: 'yes', c: false },
            })
        ).toEqual({
            kind: 'movie',
            sort: 'new',
            languages: ['de'],
            quality: null,
            sources: { a: true, c: false },
        });
    });

    it('reads back what was written', () => {
        const value = {
            kind: 'series' as const,
            sort: 'rating' as const,
            languages: ['en', 'fr'],
            quality: '4K' as const,
            sources: { one: false },
        };
        writeLibraryPreferences(value);
        expect(readLibraryPreferences()).toEqual(value);
    });

    it('survives a broken stored value and a store that refuses writes', () => {
        localStorage.setItem('iptvnator.library', '{broken');
        expect(readLibraryPreferences().kind).toBe('movie');

        const setItem = jest
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementation(() => {
                throw new Error('full');
            });
        expect(() =>
            writeLibraryPreferences(readLibraryPreferences())
        ).not.toThrow();
        setItem.mockRestore();
    });
});
