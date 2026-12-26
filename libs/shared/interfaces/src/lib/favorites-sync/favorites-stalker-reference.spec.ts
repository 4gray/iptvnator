import { extractStalkerItemId } from '../stalker-item.normalizer';
import { stalkerFavoriteReference } from './favorites-stalker-reference';

describe('historical Stalker favorite references', () => {
    it('uses the displayed provider ID when an alternative stream ID differs', () => {
        const item = {
            id: '42',
            stream_id: '84',
            favoriteContentType: 'itv' as const,
            title: 'Synthetic channel',
        };
        expect(extractStalkerItemId(item)).toBe('42');
        expect(stalkerFavoriteReference(item)).toEqual({
            provider: 'stalker',
            kind: 'live',
            id: '42',
        });
    });
    it('ignores blank series IDs and keeps numeric zero as a series ID', () => {
        const movie = { id: '', movie_id: '101', series_id: ' ' };
        expect(stalkerFavoriteReference(movie)).toMatchObject({
            kind: 'movie',
            id: '101',
        });
        expect(
            stalkerFavoriteReference({ ...movie, series_id: 0 })
        ).toMatchObject({
            kind: 'series',
            id: '0',
        });
    });
    it.each([
        [{ id: '42', category_id: 'series', series: [1, 2] }, 'embedded'],
        [{ id: '42', category_id: 'series', is_series: '1' }, 'lazy'],
        [{ id: '42', category_id: 'series' }, 'regular'],
    ] as const)('preserves legacy series origin for %o (%s)', (item, mode) => {
        expect(
            stalkerFavoriteReference({
                ...item,
                series: 'series' in item ? [...item.series] : undefined,
            })
        ).toEqual({ provider: 'stalker', kind: 'series', id: '42', mode });
    });
    it('treats a scalar series attribute as a lazy series origin', () => {
        expect(
            stalkerFavoriteReference({
                id: '42',
                category_id: 'vod',
                series: 'true',
            })
        ).toEqual({
            provider: 'stalker',
            kind: 'series',
            id: '42',
            mode: 'lazy',
        });
    });
    it.each([false, 0, '0', 'false', 'FALSE', '', null] as const)(
        'keeps the explicit negative scalar series=%o on the movie path',
        (series) => {
            expect(
                stalkerFavoriteReference({
                    id: '42',
                    category_id: 'vod',
                    series,
                })
            ).toEqual({ provider: 'stalker', kind: 'movie', id: '42' });
        }
    );
    it('keeps an unsupported scalar series marker local instead of inventing a movie identity', () => {
        expect(
            stalkerFavoriteReference({
                id: '42',
                category_id: 'vod',
                series: 'invalid-series',
            })
        ).toBeNull();
    });
    it('keeps an explicit series category reference when series metadata is unsupported', () => {
        expect(
            stalkerFavoriteReference({
                id: '42',
                category_id: 'series',
                series: 'invalid-series',
            })
        ).toEqual({
            provider: 'stalker',
            kind: 'series',
            id: '42',
            mode: 'regular',
        });
    });
    it.each(['true', ' TRUE ', '1'])(
        'keeps the supported radio marker %s',
        (radio) => {
            expect(
                stalkerFavoriteReference({
                    id: '42',
                    category_id: 7,
                    stream_type: 'live',
                    radio,
                })
            ).toEqual({ provider: 'stalker', kind: 'radio', id: '42' });
        }
    );
    it('uses the radio stream type but never infers identity from a command', () => {
        expect(
            stalkerFavoriteReference({
                id: '42',
                category_id: 7,
                stream_type: 'radio',
            })
        ).toEqual({ provider: 'stalker', kind: 'radio', id: '42' });
        expect(
            stalkerFavoriteReference({
                id: '42',
                category_id: 7,
                cmd: 'ffrt4://radio/42/index.mp3',
            })
        ).toBeNull();
    });
    it('keeps the string radio marker without widening the series predicate', () => {
        expect(
            stalkerFavoriteReference({
                id: '42',
                category_id: 7,
                stream_type: 'live',
                radio: 'true',
                is_series: 'true',
            })
        ).toEqual({ provider: 'stalker', kind: 'radio', id: '42' });
    });
});
