import {
    extractStalkerItemId,
    extractStalkerItemType,
    isStalkerRadioItem,
    normalizeStalkerDate,
} from './stalker-item.normalizer';

describe('extractStalkerItemId', () => {
    it('skips blank IDs in provider order and keeps numeric zero', () => {
        const movie = { id: '', stream_id: ' ', movie_id: ' 101 ' };
        expect(extractStalkerItemId(movie)).toBe('101');
        expect(extractStalkerItemId({ ...movie, id: NaN })).toBe('101');
        expect(extractStalkerItemId({ ...movie, series_id: 0 })).toBe('0');
        expect(extractStalkerItemId({ ...movie, stream_id: 8 })).toBe('8');
    });

    it('uses the display fallback only when every ID is blank', () => {
        expect(extractStalkerItemId({ id: ' ', movie_id: '' }, 'demo', 3)).toBe(
            'demo-3'
        );
    });
});

describe('extractStalkerItemType', () => {
    it('treats Stalker radio stations as live collection items', () => {
        expect(
            extractStalkerItemType({
                id: '40001',
                title: 'Jazz Radio',
                category_id: 'radio',
                radio: true,
            })
        ).toBe('live');
        expect(
            extractStalkerItemType({
                id: '40002',
                title: 'Rock Radio',
                category_id: 'radio-genre-1',
                radio: 'true',
            })
        ).toBe('live');
    });

    it.each([true, 1, '1'] as const)(
        'treats is_series=%o as a series item',
        (isSeries) => {
            expect(
                extractStalkerItemType({
                    id: '50001',
                    title: 'Portal Series',
                    is_series: isSeries,
                })
            ).toBe('series');
        }
    );

    it.each([true, 1, '1', 'true', 'TRUE', 'True'] as const)(
        'treats an inline series=%o attribute as a series item',
        (series) => {
            expect(
                extractStalkerItemType({
                    id: '50002',
                    title: 'Inline Series',
                    series,
                })
            ).toBe('series');
        }
    );

    it.each([false, 0, '0', 'false', '', null, undefined] as const)(
        'keeps an inline series=%o attribute on the movie path',
        (series) => {
            expect(
                extractStalkerItemType({
                    id: '50003',
                    title: 'Regular Movie',
                    series,
                })
            ).toBe('movie');
        }
    );

    it.each([false, 0, '0', 'false', undefined] as const)(
        'keeps a portal series category classified as series when series=%o',
        (series) => {
            expect(
                extractStalkerItemType({
                    id: '50004',
                    title: 'Category Series',
                    category_id: 'series',
                    series,
                })
            ).toBe('series');
        }
    );
});

describe('isStalkerRadioItem', () => {
    it('does not infer radio from a generic HTTP path segment', () => {
        expect(
            isStalkerRadioItem({
                id: '77',
                title: 'News Channel',
                cmd: 'https://media.example.com/live/radio/news/index.m3u8',
            })
        ).toBe(false);
    });
});

describe('normalizeStalkerDate', () => {
    it('normalizes SQLite UTC timestamps without relying on engine-specific parsing', () => {
        const originalParse = Date.parse;
        const parseSpy = vi
            .spyOn(Date, 'parse')
            .mockImplementation((value: string) => {
                if (value === '2026-04-21 22:49:02') {
                    return Number.NaN;
                }

                return originalParse(value);
            });

        expect(normalizeStalkerDate('2026-04-21 22:49:02')).toBe(
            '2026-04-21T22:49:02.000Z'
        );
        expect(parseSpy).not.toHaveBeenCalledWith('2026-04-21 22:49:02');
    });

    it('preserves fractional seconds in SQLite UTC timestamps', () => {
        expect(normalizeStalkerDate('2026-04-21 22:49:02.7')).toBe(
            '2026-04-21T22:49:02.700Z'
        );
    });
});
