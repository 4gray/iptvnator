import { languageNames } from './language-names';

describe('languageNames', () => {
    it('names a language as the interface language writes it', () => {
        expect(languageNames('en')('de')).toBe('German');
        expect(languageNames('ru')('EN')).toBe('английский');
    });

    it('shows a code the platform does not know in capitals', () => {
        const name = languageNames('en');
        expect(name('ZZ')).toBe('ZZ');
        expect(name('рус')).toBe('РУС');
    });

    it('falls back to the code when the locale itself is not usable', () => {
        expect(languageNames('not a locale')('de')).toBe('DE');
    });
});
