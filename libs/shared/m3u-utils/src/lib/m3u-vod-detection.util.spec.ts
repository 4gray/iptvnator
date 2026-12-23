import { SEASON_WORD_ALTERNATIVES } from '@iptvnator/shared/interfaces';
import {
    hasEpisodeMarker,
    isLikelyM3uMovie,
    isLikelyM3uVod,
} from './m3u-vod-detection.util';

const movie = (url: string, name = 'Some Movie', radio = '') => ({
    url,
    name,
    radio,
});

describe('isLikelyM3uVod', () => {
    it.each(SEASON_WORD_ALTERNATIVES.split('|'))(
        'keeps the static episode marker aligned with %s',
        (word) => {
            expect(hasEpisodeMarker('Synthetic ' + word + ' 2')).toBe(true);
            expect(hasEpisodeMarker('Synthetic 2 ' + word)).toBe(true);
        }
    );
    it.each([
        'http://host/movie.mp4',
        'http://host/episode.MKV?token=test',
        'http://host/file.webm',
        'http://host/play?ext=mp4',
        'http://host/play?format=webm',
        'http://host/movie/123',
        'http://host/movies/123.m3u8',
        'http://host/vod/123.ts',
        'http://host/series/123',
        'http://host/SERIES/123.m3u8',
    ])('recognizes %s regardless of an episode marker', (url) => {
        expect(isLikelyM3uVod(movie(url))).toBe(true);
        expect(isLikelyM3uVod(movie(url, 'Show S01E02'))).toBe(true);
        expect(isLikelyM3uVod(movie(url, 'Шоу 2 серия'))).toBe(true);
    });

    it.each([
        'http://host/live.m3u8',
        'http://host/live.ts',
        'http://host/live.m4s',
        'http://host/live',
        'http://host/audio.mp3',
        'http://host/movie/123.mpd',
        'http://host/series/123.mpd',
        'http://host/series/123?format=mpd',
        'http://host/moviestar/live',
        'http://host/series-news/live',
        'http://series/live',
        'http://host/live?redirect=/series/123',
        'http://host/live#/movie/123',
        'http://[',
        '',
    ])('preserves the existing mode for %s even with a series name', (url) => {
        expect(isLikelyM3uVod(movie(url, 'Show S01E02'))).toBe(false);
    });

    it.each([
        'http://host/live/user/pass/1234.mp4',
        'http://host/live/user/pass/1234?format=mp4',
        'http://host/live/user/pass/1234?ext=mkv',
        'http://host/live/user/pass/1234.mkv',
        'http://host/live/1234.webm',
    ])(
        'treats an Xtream-style live path %s as live, not VOD (#2429)',
        (url) => {
            expect(isLikelyM3uVod(movie(url))).toBe(false);
        }
    );

    it('still recognizes a genuine /movie/ path with a VOD extension (#2429)', () => {
        expect(
            isLikelyM3uVod(movie('http://host/movie/user/pass/1234.mp4'))
        ).toBe(true);
    });

    // `live` winning on any segment would turn these movies into live
    // channels, because Xtream credentials can read `live`
    // (`/movie/<user>/<pass>/<id>`). The route is the first path segment, so
    // `live` must only win when it precedes the movie/series route (#2641).
    it.each([
        'http://host/movie/live/pass/1234.mp4',
        'http://host/movies/live/pass/1234.mp4',
        'http://host/vod/live/pass/1234.mp4',
        'http://host/series/live/pass/1234.mp4',
    ])('keeps %s as VOD when live is only a credential (#2641)', (url) => {
        expect(isLikelyM3uVod(movie(url))).toBe(true);
    });

    it('still recognizes a movie whose credential reads live as a movie (#2641)', () => {
        expect(
            isLikelyM3uMovie(movie('http://host/movie/live/pass/1234.mp4'))
        ).toBe(true);
    });

    it('excludes radio and missing channels', () => {
        expect(
            isLikelyM3uVod(movie('http://host/file.mp4', 'Radio', 'true'))
        ).toBe(false);
        expect(isLikelyM3uVod(null)).toBe(false);
        expect(isLikelyM3uVod(undefined)).toBe(false);
    });

    it('keeps movie metadata detection narrower than VOD playback', () => {
        const episode = movie('http://host/series/123.mp4');
        expect(isLikelyM3uVod(episode)).toBe(true);
        expect(isLikelyM3uMovie(episode)).toBe(false);
    });
});

describe('isLikelyM3uMovie', () => {
    describe('movie container extensions', () => {
        it.each([
            'http://host/films/Dune.Part.Two.2024.mkv',
            'http://host/films/Dune.mp4',
            'http://host/films/OLDBOY.MKV',
            'http://host/films/movie.avi',
            'http://host/films/movie.webm',
            'http://host/films/clip.m4v',
        ])('recognizes %s', (url) => {
            expect(isLikelyM3uMovie(movie(url))).toBe(true);
        });

        it('recognizes a query-declared extension', () => {
            expect(isLikelyM3uMovie(movie('http://host/stream?ext=mp4'))).toBe(
                true
            );
        });

        it.each([
            'http://host/live/channel.ts',
            'http://host/live/channel.m3u8',
            'http://host/live/segment.m4s',
            'http://host/live/audio.mp3',
            'http://host/live/audio.aac',
            'http://host/live/channel',
        ])('does not treat streaming/audio URL %s as a movie', (url) => {
            expect(isLikelyM3uMovie(movie(url))).toBe(false);
        });
    });

    describe('xtream-style path segments', () => {
        it('recognizes /movie/ paths without a file extension', () => {
            expect(
                isLikelyM3uMovie(movie('http://host/movie/user/pass/12345'))
            ).toBe(true);
        });

        it('recognizes HLS VOD under /movie/', () => {
            expect(
                isLikelyM3uMovie(
                    movie('http://host/movie/user/pass/12345.m3u8')
                )
            ).toBe(true);
        });

        it.each(['movies', 'vod'])('recognizes /%s/ segment', (segment) => {
            expect(
                isLikelyM3uMovie(movie(`http://host/${segment}/12345`))
            ).toBe(true);
        });

        it('is case-insensitive about the segment', () => {
            expect(
                isLikelyM3uMovie(movie('http://host/MOVIE/user/pass/1'))
            ).toBe(true);
        });

        it('does not fire on a segment merely containing the word', () => {
            expect(
                isLikelyM3uMovie(movie('http://host/moviestar-tv/live'))
            ).toBe(false);
        });

        it('treats /series/ as episodes, not movies, even with a movie container', () => {
            expect(
                isLikelyM3uMovie(movie('http://host/series/user/pass/777.mkv'))
            ).toBe(false);
        });
    });

    describe('exclusions', () => {
        it('never treats a radio entry as a movie', () => {
            expect(
                isLikelyM3uMovie(movie('http://host/x.mp4', 'Jazz FM', 'true'))
            ).toBe(false);
        });

        it('never treats a DASH URL as a movie, even under /movie/', () => {
            expect(
                isLikelyM3uMovie(movie('http://host/movie/stream.mpd'))
            ).toBe(false);
        });

        it('skips entries whose name carries an episode marker', () => {
            expect(
                isLikelyM3uMovie(
                    movie('http://host/f/x.mkv', 'Breaking Bad S01E02')
                )
            ).toBe(false);
        });

        it('handles null and missing urls', () => {
            expect(isLikelyM3uMovie(null)).toBe(false);
            expect(isLikelyM3uMovie(undefined)).toBe(false);
            expect(isLikelyM3uMovie(movie(''))).toBe(false);
        });

        it('handles unparseable urls without throwing', () => {
            expect(isLikelyM3uMovie(movie('http://['))).toBe(false);
        });
    });
});

describe('hasEpisodeMarker', () => {
    it.each([
        'Breaking Bad S01E02',
        'Breaking Bad s1.e2',
        'Breaking Bad S01 E02',
        'Breaking Bad 1x02',
        'The Boys Season 3',
        'The Boys season_02',
        'Sherlock Episode 5',
        'Dark Folge 3',
        'La Casa de Papel Episodio 2',
        'Шерлок 2 серия',
        'Во все тяжкие 1 сезон',
        'Пацаны 3-й сезон',
        'Эпизод 4 Шерлок',
    ])('detects "%s"', (name) => {
        expect(hasEpisodeMarker(name)).toBe(true);
    });

    it.each([
        'Dune Part Two',
        '4x4',
        '2001: A Space Odyssey',
        '1917',
        'Se7en',
        'Postseason Story',
        'The Fifth Season',
        'Друзья Оушена 13',
        '',
    ])('does not fire on "%s"', (name) => {
        expect(hasEpisodeMarker(name)).toBe(false);
    });

    // Documented cost of the conservative gate: a real film whose NAME
    // carries an episode word is skipped and keeps the current live-style
    // view. Safe direction — never mis-enrich a series episode as a film.
    it('skips "Star Wars: Episode 1" by design', () => {
        expect(hasEpisodeMarker('Star Wars: Episode 1')).toBe(true);
    });

    it('handles null/undefined', () => {
        expect(hasEpisodeMarker(null)).toBe(false);
        expect(hasEpisodeMarker(undefined)).toBe(false);
    });
});
