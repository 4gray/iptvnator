import {
    extractStalkerItemType,
    isStalkerRadioItem,
    normalizeStalkerDate,
} from './stalker-item.normalizer';
import { hasStalkerRadioTypeConflict } from './favorites-sync/favorites-stalker-reference';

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
        'treats is_series=%p as a series item',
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
});

describe('isStalkerRadioItem', () => {
    it.each([
        [{ radio: false }, true],
        [{ radio: 0, favoriteContentType: 'radio' }, true],
        [{ stream_type: 'itv' }, true],
        [{ category_id: ' ITV ' }, true],
        [{ category_id: 'itv', radio: true }, false],
        [{ category_id: ' TV ', radio: 'true' }, false],
        [{ category_id: 'live', radio: '1' }, false],
        [{ category_id: 'itv', radio: false }, true],
        [{ category_id: 'itv', favoriteContentType: 'radio' }, false],
        [{ category_id: 'itv', stream_type: 'radio' }, false],
        [{ category_id: 'itv', stream_type: 'radio', radio: false }, true],
        [
            {
                category_id: 'itv',
                cmd: 'https://media.example/?path=udp://radio/synthetic',
            },
            true,
        ],
        [{ category_id: 'vod' }, true],
        [{ category_id: 'vod', radio: true }, true],
        [{ category_id: 'radio' }, false],
        [{ category_id: 8 }, false],
        [{ favoriteContentType: 'itv' }, true],
        [{ radio: '', stream_type: ' ', favoriteContentType: 'radio' }, false],
        [{ radio: 'true', stream_type: 'radio' }, false],
        [{ radio: 'true', stream_type: 'live' }, false],
        [{ favoriteContentType: 'radio', stream_type: 'live' }, false],
        [{ stream_type: 'live' }, true],
        [{ radio: 'true', stream_type: 'itv' }, true],
        [{ radio: 'true', favoriteContentType: 'itv' }, true],
        [{}, false],
    ])('checks raw radio endpoint type information (%j)', (row, conflict) => {
        expect(
            hasStalkerRadioTypeConflict(row as Record<string, unknown>)
        ).toBe(conflict);
    });
    it('recognizes an explicit radio favorite content type without inferring television rows', () => {
        expect(isStalkerRadioItem({ favoriteContentType: 'radio' })).toBe(true);
        expect(isStalkerRadioItem({ favoriteContentType: 'itv' })).toBe(false);
    });
    it.each([
        ['ffrt4://radio/42/index.mp3', true],
        [' ffmpeg FFRT4://RADIO/42/index.mp3 ', true],
        ['https://media.example/live/radio/42/index.m3u8', false],
        ['https://media.example/?path=udp://radio/42', false],
    ])('checks the authority of the command URL (%s)', (cmd, isRadio) => {
        expect(isStalkerRadioItem({ cmd })).toBe(isRadio);
    });
});

describe('normalizeStalkerDate', () => {
    it('normalizes SQLite UTC timestamps without relying on engine-specific parsing', () => {
        const originalParse = Date.parse;
        const parseSpy = jest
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
