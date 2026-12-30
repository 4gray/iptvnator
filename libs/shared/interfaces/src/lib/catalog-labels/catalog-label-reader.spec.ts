import {
    type CatalogLabelRow,
    createCatalogLabelReader,
} from './catalog-label-reader';

const CATEGORY = 1;

function read(
    title: string,
    category = '',
    rows: CatalogLabelRow[] | null = null
) {
    return createCatalogLabelReader(new Map([[CATEGORY, category]]), rows).read(
        title,
        CATEGORY
    );
}

function rowsOf(count: number, title: (n: number) => string, categoryId = 1) {
    return Array.from({ length: count }, (_, n) => ({
        title: title(n),
        categoryId,
    }));
}

describe('createCatalogLabelReader', () => {
    it.each([
        ['DE - Night Ferry (2021)', 'de', 'Night Ferry', 2021],
        ['|FR| Night Ferry - 2021', 'fr', 'Night Ferry', 2021],
        ['[NL] Night Ferry', 'nl', 'Night Ferry', null],
        ['EN: Night Ferry', 'en', 'Night Ferry', null],
        ['Night Ferry (2021) DE NEU', 'de', 'Night Ferry', 2021],
        ['Night Ferry [IT]', 'it', 'Night Ferry', null],
        ['Night Ferry (2021) [Hindi]', 'hi', 'Night Ferry', 2021],
        ['4K-DE-DV - Night Ferry', 'de', 'Night Ferry', null],
        ['BE-NL - Night Ferry', 'nl', 'Night Ferry', null],
        ['IN - TAMIL - Night Ferry', 'ta', 'Night Ferry', null],
        ['EN - Night Ferry [MULTI-SUB] - 2021', 'en', 'Night Ferry', 2021],
    ])('reads %s', (raw, language, title, year) => {
        expect(read(raw)).toMatchObject({ language, title, year });
    });

    it('takes the language of the category when the title names none', () => {
        expect(read('Night Ferry', 'VOD | DE - THRILLER').language).toBe('de');
        expect(read('Night Ferry', 'SRS | SPANISH').language).toBe('es');
        expect(read('Night Ferry', 'Drama').language).toBeNull();
    });

    it('prefers the title over the category', () => {
        expect(read('EN - Night Ferry', 'FR | FILMS').language).toBe('en');
    });

    it('removes a service from the title and keeps the language open', () => {
        expect(read('NF - Night Ferry', 'NETFLIX MOVIES')).toMatchObject({
            language: null,
            title: 'Night Ferry',
        });
    });

    it.each([
        ['IT - 2017', 'IT - 2017'],
        ['Night Ferry (US)', 'Night Ferry (US)'],
        ['Ward 2049', 'Ward 2049'],
        ['Night Ferry (Fin)', 'Night Ferry (Fin)'],
        ['WHO - Night Ferry', 'WHO - Night Ferry'],
        ['4K', '4K'],
    ])('keeps the name %s', (raw, title) => {
        expect(read(raw)).toMatchObject({ language: null, title });
    });

    it('wants a dash tag to be used more than once in a known list', () => {
        const single = [{ title: 'IT - Night Ferry', categoryId: CATEGORY }];
        expect(read('IT - Night Ferry', '', single).language).toBeNull();
        expect(
            read(
                'IT - Night Ferry',
                '',
                rowsOf(3, (n) => `IT - Film ${n}`)
            ).language
        ).toBe('it');
    });

    describe('subtitles', () => {
        it('reads a subtitled copy as subtitles, not as sound', () => {
            expect(
                read('Night Ferry [L]', 'Filmes | Legendados')
            ).toMatchObject({
                language: null,
                subtitles: 'pt',
                title: 'Night Ferry',
            });
            expect(read('FR - Night Ferry VOSTFR')).toMatchObject({
                language: null,
                subtitles: 'fr',
            });
            expect(read('EN - Night Ferry [SUB]')).toMatchObject({
                language: null,
                subtitles: 'en',
            });
        });

        it('reads the shelves of Arabic viewers', () => {
            expect(
                read('Night Ferry', 'AR | أفلام أجنبية مترجمة')
            ).toMatchObject({ language: null, subtitles: 'ar' });
            expect(
                read('Night Ferry', 'AR | أفلام تركية مترجمة')
            ).toMatchObject({ language: 'tr', subtitles: 'ar' });
            expect(read('Night Ferry', 'AR | مسلسلات مدبلجة')).toMatchObject({
                language: 'ar',
                subtitles: null,
            });
            expect(read('EAR - Night Ferry')).toMatchObject({
                language: 'en',
                subtitles: 'ar',
            });
            expect(read('AR - Night Ferry', 'AR - أفلام أجنبية')).toMatchObject(
                { language: null, subtitles: 'ar' }
            );
        });
    });

    describe('what a source teaches', () => {
        const learned = (category: string) =>
            read(
                'GE - Night Ferry',
                category,
                rowsOf(5, (n) => `GE - Film ${n}`)
            );

        it('learns a tag with several meanings from its categories', () => {
            expect(learned('SRS | DEUTSCH').language).toBe('de');
        });

        it('leaves the tag in the title when no category explains it', () => {
            expect(learned('SRS | NEW')).toMatchObject({
                language: null,
                title: 'GE - Night Ferry',
            });
        });

        it('reads "(KR)" as the country where the source marks countries', () => {
            const rows = rowsOf(3, (n) => `Show ${n} (US)`);
            expect(read('Night Ferry (KR)', '', rows)).toMatchObject({
                language: null,
                title: 'Night Ferry',
            });
            expect(read('Night Ferry (KR)').language).toBe('ko');
        });
    });

    it('reads the quality from the tag, the title or the category', () => {
        expect(read('4K-DE - Night Ferry').quality).toBe('4K');
        expect(read('Night Ferry [1080p]')).toMatchObject({
            quality: 'FHD',
            title: 'Night Ferry',
        });
        expect(read('Night Ferry', 'FILMS UHD').quality).toBe('4K');
        expect(read('Night Ferry').quality).toBeNull();
    });
});
