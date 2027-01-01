import type { XtreamSerieDetails } from '@iptvnator/shared/interfaces';
import { normalizeXtreamSeriesEpisodes } from './xtream-series-episode-fields';

function normalize(episode: Record<string, unknown>) {
    const details = { episodes: { '1': [episode] } };
    return normalizeXtreamSeriesEpisodes(
        details as unknown as XtreamSerieDetails
    ).episodes['1'][0];
}

describe('normalizeXtreamSeriesEpisodes', () => {
    it.each([[7], [[]], [{ a: 1 }], [true], [null]])(
        'leaves only text in the fields the page reads as text (%j)',
        (value) => {
            const { title, info } = normalize({
                title: value,
                info: {
                    releasedate: value,
                    plot: value,
                    duration: value,
                    movie_image: value,
                },
            });
            const text = value === 7 ? '7' : '';
            expect(title).toBe(text);
            expect(info).toEqual({
                releasedate: '',
                plot: text,
                duration: text,
                movie_image: text,
            });
        }
    );

    it('keeps strings, other fields and absent fields as sent', () => {
        const episode = {
            id: '11',
            title: ' Pilot ',
            info: { releasedate: '2012-10-10', duration_secs: 60, plot: '-' },
        };
        expect(normalize(structuredClone(episode))).toEqual(episode);
    });

    it.each([[undefined], [null], [[]], [{}], [{ episodes: null }]])(
        'passes a response without episodes through (%j)',
        (details) => {
            expect(normalizeXtreamSeriesEpisodes(details as never)).toEqual(
                details
            );
        }
    );

    it('reads seasons sent as an array and skips broken entries', () => {
        const details = {
            episodes: [[null, { title: 5, info: [] }], null],
        };
        expect(
            normalizeXtreamSeriesEpisodes(details as never).episodes
        ).toEqual([[null, { title: '5', info: [] }], null]);
    });
});
