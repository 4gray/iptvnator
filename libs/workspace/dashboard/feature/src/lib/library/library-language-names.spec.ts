import { libraryLanguageNames } from './library-language-names';

describe('libraryLanguageNames', () => {
    it('names a language in the interface language, capitalised', () => {
        expect(libraryLanguageNames('en')('de')).toBe('German');
    });

    it('shows a code the platform does not know in capitals', () => {
        const name = libraryLanguageNames('en');
        expect(name('zz')).toBe('ZZ');
        expect(name('not a tag')).toBe('NOT A TAG');
    });

    it('falls back to the code when the locale itself is not usable', () => {
        expect(libraryLanguageNames('not a locale')('de')).toBe('DE');
    });
});
