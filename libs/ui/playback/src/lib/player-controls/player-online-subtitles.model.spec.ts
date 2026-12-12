import {
    parseSubtitleQuery,
    subtitleLanguageForAppLanguage,
} from './player-online-subtitles.model';

describe('parseSubtitleQuery', () => {
    it.each([
        ['Big Buck Bunny (2008)', 'Big Buck Bunny', 2008],
        ['EN: Big Buck Bunny |4K|', 'Big Buck Bunny', null],
        ['Sintel* [MULTI] 2010 1080p', 'Sintel', 2010],
        ['4K | Tears of Steel', 'Tears of Steel', null],
        ['', '', null],
    ])('%s', (title, query, year) => {
        expect(parseSubtitleQuery(title)).toEqual({ query, year });
    });
});

describe('subtitleLanguageForAppLanguage', () => {
    it('maps app languages to OpenSubtitles codes', () => {
        expect(subtitleLanguageForAppLanguage('tr')).toBe('tur');
        expect(subtitleLanguageForAppLanguage('pt-BR')).toBe('pob');
        expect(subtitleLanguageForAppLanguage('de-AT')).toBe('ger');
        expect(subtitleLanguageForAppLanguage(undefined)).toBe('eng');
    });
});
