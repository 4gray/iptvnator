import {
    catalogVersionFormats,
    withoutTrailingFormat,
} from './catalog-version-formats.util';

const version = (title: string, category = '') => ({ title, category });

describe('catalog version formats', () => {
    it('lists each stated format once, best first', () => {
        expect(
            catalogVersionFormats([
                version('Red Harbor HD'),
                version('Red Harbor (720p)'),
                version('4K-DE - Red Harbor'),
                version('Red Harbor [1080p]'),
                version('Red Harbor UHD'),
            ])
        ).toEqual(['4K', 'FHD', 'HD']);
    });

    it('asks the category only when the title says nothing', () => {
        expect(
            catalogVersionFormats([
                version('Red Harbor', 'Movies 4K'),
                version('Red Harbor FHD', 'Movies 4K HD'),
                version('Red Harbor', 'Drama'),
            ])
        ).toEqual(['4K', 'FHD']);
        expect(catalogVersionFormats([version('Red Harbor')])).toEqual([]);
    });

    it('drops the format at the end of a name, never the whole name', () => {
        expect(withoutTrailingFormat('Red Harbor (2021) 4K')).toBe(
            'Red Harbor (2021)'
        );
        expect(withoutTrailingFormat('Red Harbor [1080p] HD')).toBe(
            'Red Harbor'
        );
        expect(withoutTrailingFormat('4K')).toBe('4K');
    });
});
