import {
    TRACK_LANGUAGE_CODES,
    normalizeTrackLanguage,
    preferredLanguageTrackId,
} from './track-language.util';

describe('normalizeTrackLanguage', () => {
    it('folds ISO 639-2 codes and BCP 47 tags to ISO 639-1', () => {
        expect(normalizeTrackLanguage('ger')).toBe('de');
        expect(normalizeTrackLanguage('deu')).toBe('de');
        expect(normalizeTrackLanguage(' ENG ')).toBe('en');
        expect(normalizeTrackLanguage('pt-BR')).toBe('pt');
        expect(normalizeTrackLanguage('zh_Hant')).toBe('zh');
    });

    it('folds codes outside the table through the runtime', () => {
        expect(normalizeTrackLanguage('kat')).toBe('ka');
        expect(normalizeTrackLanguage('geo')).toBe('ka');
        expect(normalizeTrackLanguage('ka')).toBe('ka');
    });

    it('keeps a code with no two-letter form and rejects non-languages', () => {
        expect(normalizeTrackLanguage('fil')).toBe('fil');
        expect(normalizeTrackLanguage('und')).toBeNull();
        expect(normalizeTrackLanguage('Commentary')).toBeNull();
        expect(normalizeTrackLanguage('')).toBeNull();
        expect(normalizeTrackLanguage(undefined)).toBeNull();
    });

    it('offers each language once', () => {
        expect(new Set(TRACK_LANGUAGE_CODES).size).toBe(
            TRACK_LANGUAGE_CODES.length
        );
        expect(TRACK_LANGUAGE_CODES).toContain('de');
    });
});

describe('preferredLanguageTrackId', () => {
    const tracks = [
        { id: 1, selected: true, language: 'eng' },
        { id: 2, selected: false, language: 'rus' },
        { id: 3, selected: false, language: 'rus' },
        { id: 4, selected: false },
    ];

    it('picks the first track in the preferred language', () => {
        expect(preferredLanguageTrackId(tracks, 'ru')).toBe(2);
    });

    it('leaves the selection when it already matches', () => {
        expect(preferredLanguageTrackId(tracks, 'en')).toBeNull();
        expect(
            preferredLanguageTrackId(
                [
                    { id: 2, selected: false, language: 'rus' },
                    { id: 3, selected: true, language: 'ru' },
                ],
                'ru'
            )
        ).toBeNull();
    });

    it('does nothing without a preference or a matching track', () => {
        expect(preferredLanguageTrackId(tracks, '')).toBeNull();
        expect(preferredLanguageTrackId(tracks, 'ja')).toBeNull();
        expect(preferredLanguageTrackId([], 'ru')).toBeNull();
    });
});
