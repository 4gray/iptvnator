import { catalogCardLanguages } from './catalog-card-languages';
import type { CatalogLabels } from './catalog-label.model';
import {
    catalogLanguageShortName,
    createCatalogLanguageNames,
} from './catalog-label-names';
import { resolveCatalogLabelLanguages } from './catalog-label-options';

const copy = (
    language: string | null,
    subtitles: string | null = null
): CatalogLabels => ({
    language,
    subtitles,
    quality: null,
    title: 'Night Ferry',
    year: null,
});

describe('catalogCardLanguages', () => {
    it('puts the viewer’s languages first, in their order', () => {
        expect(
            catalogCardLanguages(
                [copy('fr'), copy('en'), copy('de')],
                ['de', 'en']
            ).map(({ code, preferred }) => [code, preferred])
        ).toEqual([
            ['de', true],
            ['en', true],
            ['fr', false],
        ]);
    });

    it('marks a language that only subtitles have', () => {
        expect(
            catalogCardLanguages([copy('en', 'ar'), copy(null, 'de')], [])
        ).toMatchObject([
            { code: 'en', subtitles: false },
            { code: 'ar', subtitles: true },
            { code: 'de', subtitles: true },
        ]);
        expect(
            catalogCardLanguages([copy('en', 'de'), copy('de')], ['de'])[0]
                .subtitles
        ).toBe(false);
    });
});

describe('resolveCatalogLabelLanguages', () => {
    const defaults = { uiLanguage: 'de', audioLanguage: 'ru' };

    it('follows the app and audio language until languages are chosen', () => {
        expect(resolveCatalogLabelLanguages([], defaults)).toEqual([
            'de',
            'ru',
            'en',
        ]);
        expect(
            resolveCatalogLabelLanguages([], {
                uiLanguage: 'pt-BR',
                audioLanguage: '',
            })
        ).toEqual(['pt', 'en']);
        expect(resolveCatalogLabelLanguages(['fr'], defaults)).toEqual(['fr']);
    });
});

describe('names of languages', () => {
    it('writes a language the way providers do and in the app language', () => {
        const nameOf = createCatalogLanguageNames('de', (key) => key);
        expect(catalogLanguageShortName('uk')).toBe('UA');
        expect(catalogLanguageShortName('de')).toBe('DE');
        expect(nameOf('fr')).toBe('Französisch');
        expect(nameOf('mul')).toBe('PORTALS.LABELS.MULTI');
    });
});
