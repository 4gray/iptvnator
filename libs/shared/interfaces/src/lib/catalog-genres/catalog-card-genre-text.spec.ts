import { catalogCardGenreText } from './catalog-genres';

describe('catalogCardGenreText', () => {
    it('keeps the card own genre when it has one', () => {
        expect(catalogCardGenreText('Drama, Crime', 'VOD | Action')).toBe(
            'Drama, Crime'
        );
    });

    it('falls back to the category name when the card names none', () => {
        expect(catalogCardGenreText(undefined, 'VOD | Action')).toBe(
            'VOD | Action'
        );
        expect(catalogCardGenreText('', 'Movies | Drama')).toBe('Movies | Drama');
        expect(catalogCardGenreText(null, 'VOD | Action')).toBe('VOD | Action');
        expect(catalogCardGenreText(7, 'VOD | Action')).toBe('VOD | Action');
    });

    it('returns null when neither names a genre', () => {
        expect(catalogCardGenreText(undefined, undefined)).toBeNull();
        expect(catalogCardGenreText('', '')).toBeNull();
        expect(catalogCardGenreText(undefined, null)).toBeNull();
    });
});
