import type { CatalogLabels } from './catalog-label.model';
import {
    buildCatalogLabelFacets,
    matchesCatalogLabels,
} from './catalog-label-filter';

const labels = (part: Partial<CatalogLabels>): CatalogLabels => ({
    language: null,
    subtitles: null,
    quality: null,
    title: 'Night Ferry',
    year: null,
    ...part,
});

describe('matchesCatalogLabels', () => {
    const subtitled = labels({
        language: 'en',
        subtitles: 'ar',
        quality: '4K',
    });

    it('finds a language in the sound and in the subtitles', () => {
        for (const language of ['en', 'ar'])
            expect(
                matchesCatalogLabels(subtitled, { language, quality: null })
            ).toBe(true);
        expect(
            matchesCatalogLabels(subtitled, { language: 'de', quality: null })
        ).toBe(false);
    });

    it('finds rows without a language under "none"', () => {
        const filter = { language: 'none', quality: null };
        expect(matchesCatalogLabels(labels({}), filter)).toBe(true);
        expect(matchesCatalogLabels(subtitled, filter)).toBe(false);
    });

    it('needs language and quality in the same copy', () => {
        expect(
            matchesCatalogLabels(subtitled, { language: 'en', quality: 'HD' })
        ).toBe(false);
    });
});

describe('buildCatalogLabelFacets', () => {
    it('counts a card once per language of its copies', () => {
        expect(
            buildCatalogLabelFacets([
                [
                    labels({ language: 'de' }),
                    labels({ language: 'de', quality: 'HD' }),
                ],
                [labels({ language: 'en', subtitles: 'de', quality: '4K' })],
                [labels({})],
            ])
        ).toEqual({
            languages: [
                { key: 'de', count: 2 },
                { key: 'en', count: 1 },
            ],
            notStated: 1,
            qualities: [
                { key: '4K', count: 1 },
                { key: 'HD', count: 1 },
            ],
        });
    });
});
