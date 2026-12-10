import { normalizePwaCatalogContent } from './pwa-content-metadata';

describe('normalizePwaCatalogContent catalog dates', () => {
    it('keeps provider order and uses the actual addition time for series', () => {
        const series = normalizePwaCatalogContent(
            [
                {
                    series_id: 45,
                    added: '1700000000123',
                    last_modified: '1700000300',
                },
                { series_id: 3, last_modified: '1700000200' },
            ],
            'series'
        );

        expect(series).toEqual([
            expect.objectContaining({
                xtream_id: 45,
                catalog_added: 1700000000123,
                last_modified: '1700000300',
            }),
            expect.objectContaining({
                xtream_id: 3,
                catalog_added: 1700000200000,
            }),
        ]);
    });

    it('keeps update dates on movie rows for Recently added', () => {
        const [movie] = normalizePwaCatalogContent(
            [{ stream_id: 25, last_modified: '1700000200' }],
            'movie'
        );

        expect(movie).toMatchObject({
            added: '1700000200',
            catalog_added: 0,
        });
    });
});
