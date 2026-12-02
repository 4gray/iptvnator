import {
    XTREAM_CLIENT_USER_AGENT,
    type XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import { createXtreamSeriesDownloadAdapter } from './xtream-series-download.adapter';

const POSTER_URL = 'https://images.test/stills/the-one.jpg';

const OPTIONS = {
    playlistId: 'playlist-1',
    seriesId: 900,
    title: 'Signal House',
    serverUrl: 'http://host/',
    username: 'user',
    password: 'pass',
    userAgent: 'ProtectedProvider/1.0',
    referrer: 'https://referrer.test/series',
    origin: 'https://origin.test',
    metadataContext: {
        language: 'en',
        title: 'Signal House',
        plot: 'Series plot',
    },
} as const;

function episode(
    overrides: Partial<XtreamSerieEpisode> = {}
): XtreamSerieEpisode {
    return {
        id: '55',
        episode_num: 3,
        title: 'The One',
        container_extension: 'mkv',
        info: {
            plot: 'Episode plot',
            movie_image: POSTER_URL,
        },
        custom_sid: '',
        added: '',
        season: 2,
        direct_source: '',
        ...overrides,
    };
}

describe('createXtreamSeriesDownloadAdapter', () => {
    it('encodes the credentials and normalizes the server like playback', async () => {
        // A `#` would end the path, so the provider would see "pa" as the
        // password; `/` would add a path segment.
        const candidate = createXtreamSeriesDownloadAdapter({
            ...OPTIONS,
            serverUrl: ' http://host.example/panel/ ',
            username: ' user name ',
            password: 'pa#ss/1%',
        }).createCandidate(episode(), '1');
        if (!candidate) throw new Error('expected a candidate');

        expect((await candidate.prepare()).url).toBe(
            'http://host.example/panel/series/user%20name/pa%23ss%2F1%25/55.mkv'
        );
    });

    it('fails the submission instead of downloading from an unusable server URL', async () => {
        const candidate = createXtreamSeriesDownloadAdapter({
            ...OPTIONS,
            serverUrl: 'not a url',
        }).createCandidate(episode(), '1');
        if (!candidate) throw new Error('expected a candidate');

        await expect(candidate.prepare()).rejects.toThrow(
            'Invalid Xtream server URL'
        );
    });

    it('creates a canonical candidate and prepares the complete Xtream request', async () => {
        const adapter = createXtreamSeriesDownloadAdapter(OPTIONS);

        const candidate = adapter.createCandidate(episode(), '1');

        expect(candidate?.identity).toEqual({
            playlistId: 'playlist-1',
            contentType: 'episode',
            xtreamId: 55,
            seriesXtreamId: 900,
            seasonNumber: 2,
            episodeNumber: 3,
        });
        if (!candidate) {
            throw new Error('expected a valid Xtream episode candidate');
        }

        const request = await candidate.prepare();
        const { metadataSnapshot, ...requestWithoutSnapshot } = request;
        expect(requestWithoutSnapshot).toEqual({
            playlistId: 'playlist-1',
            xtreamId: 55,
            contentType: 'episode',
            title: 'Signal House - S02E03 - The One',
            url: 'http://host/series/user/pass/55.mkv',
            posterUrl: POSTER_URL,
            seriesXtreamId: 900,
            seasonNumber: 2,
            episodeNumber: 3,
            headers: {
                userAgent: 'ProtectedProvider/1.0',
                referer: 'https://referrer.test/series',
                origin: 'https://origin.test',
            },
        });
        expect(metadataSnapshot).toEqual({
            version: 1,
            language: 'en',
            mediaKind: 'series',
            title: 'Signal House',
            plot: 'Series plot',
            episode: {
                seasonNumber: 2,
                episodeNumber: 3,
                title: 'The One',
                plot: 'Episode plot',
                stillUrl: POSTER_URL,
            },
            enrichedAt: expect.any(String),
        });
    });

    it('coerces numeric provider episode metadata into a valid request', async () => {
        const candidate = createXtreamSeriesDownloadAdapter(
            OPTIONS
        ).createCandidate(
            episode({
                title: 1600 as unknown as string,
                container_extension: 1600 as unknown as string,
                info: {
                    plot: 1600 as unknown as string,
                    movie_image: POSTER_URL,
                },
            }),
            '1'
        );
        if (!candidate) throw new Error('expected a candidate');

        const request = await candidate.prepare();

        expect(request.title).toBe('Signal House - S02E03 - 1600');
        expect(request.url).toBe('http://host/series/user/pass/55.1600');
        expect(request.metadataSnapshot?.episode).toEqual({
            seasonNumber: 2,
            episodeNumber: 3,
            title: '1600',
            plot: '1600',
            stillUrl: POSTER_URL,
        });
    });

    it('omits unusable episode titles and falls back for empty series titles', async () => {
        const candidate = createXtreamSeriesDownloadAdapter({
            ...OPTIONS,
            title: '',
        }).createCandidate(
            episode({
                title: { value: 'object title' } as unknown as string,
            }),
            '1'
        );
        if (!candidate) throw new Error('expected a candidate');

        const request = await candidate.prepare();

        expect(request.title).toBe('Series - S02E03');
        expect(request.metadataSnapshot?.episode).not.toHaveProperty('title');
    });

    it('keeps the Xtream client user-agent fallback for episode downloads', async () => {
        const adapter = createXtreamSeriesDownloadAdapter({
            ...OPTIONS,
            userAgent: '   ',
            referrer: undefined,
            origin: undefined,
        });

        const candidate = adapter.createCandidate(episode(), '1');

        await expect(candidate?.prepare()).resolves.toEqual(
            expect.objectContaining({
                headers: {
                    userAgent: XTREAM_CLIENT_USER_AGENT,
                    referer: undefined,
                    origin: undefined,
                },
            })
        );
    });

    it('preserves specials season zero and the existing fallback rules', async () => {
        const adapter = createXtreamSeriesDownloadAdapter(OPTIONS);
        const specials = adapter.createCandidate(
            episode({ season: 0, episode_num: 0 }),
            '4'
        );
        const stringSpecials = adapter.createCandidate(
            episode({ season: '0' as unknown as number }),
            '4'
        );
        const fromSeasonKey = adapter.createCandidate(
            episode({ season: Number.NaN }),
            '0'
        );
        const defaults = adapter.createCandidate(
            episode({ season: Number.NaN, episode_num: Number.NaN }),
            undefined
        );

        expect(specials?.identity).toEqual(
            expect.objectContaining({ seasonNumber: 0, episodeNumber: 1 })
        );
        expect(stringSpecials?.identity).toEqual(
            expect.objectContaining({ seasonNumber: 0, episodeNumber: 3 })
        );
        expect(fromSeasonKey?.identity).toEqual(
            expect.objectContaining({ seasonNumber: 0, episodeNumber: 3 })
        );
        expect(defaults?.identity).toEqual(
            expect.objectContaining({ seasonNumber: 1, episodeNumber: 1 })
        );
        await expect(specials?.prepare()).resolves.toEqual(
            expect.objectContaining({
                title: 'Signal House - S00E01 - The One',
            })
        );
    });

    it.each([null, '', '   '] as const)(
        'uses the season key for a missing runtime season value %p',
        (season) => {
            const adapter = createXtreamSeriesDownloadAdapter(OPTIONS);

            expect(
                adapter.createCandidate(
                    episode({ season: season as unknown as number }),
                    '2'
                )?.identity
            ).toEqual(expect.objectContaining({ seasonNumber: 2 }));
        }
    );

    it('builds the episode path like playback and falls back to mp4', async () => {
        const adapter = createXtreamSeriesDownloadAdapter({
            ...OPTIONS,
            serverUrl: 'http://host/base//',
            username: 'u@ser',
            password: 'p/a',
        });
        const candidate = adapter.createCandidate(
            episode({ container_extension: '' }),
            undefined
        );

        await expect(candidate?.prepare()).resolves.toEqual(
            expect.objectContaining({
                url: 'http://host/base/series/u%40ser/p%2Fa/55.mp4',
            })
        );
    });

    it.each([
        ['missing server URL', { serverUrl: undefined }, {}, undefined],
        ['empty server URL', { serverUrl: '   ' }, {}, undefined],
        ['missing username', { username: undefined }, {}, undefined],
        ['empty username', { username: '' }, {}, undefined],
        ['missing password', { password: undefined }, {}, undefined],
        ['empty password', { password: '   ' }, {}, undefined],
        ['missing playlist id', { playlistId: undefined }, {}, undefined],
        ['empty playlist id', { playlistId: '   ' }, {}, undefined],
        ['unsafe episode id', {}, { id: 'not-an-id' }, undefined],
        ['non-positive episode id', {}, { id: '0' }, undefined],
        [
            'unsafe series id',
            { seriesId: Number.MAX_SAFE_INTEGER + 1 },
            {},
            undefined,
        ],
        ['non-positive series id', { seriesId: 0 }, {}, undefined],
        ['unsafe season', {}, { season: 1.5 }, undefined],
        ['unsafe episode number', {}, { episode_num: -1 }, undefined],
        ['unsafe fallback season', {}, { season: Number.NaN }, '-2'],
    ] as const)(
        'returns null for %s',
        (_label, optionOverrides, episodeOverrides, fallbackSeasonKey) => {
            const adapter = createXtreamSeriesDownloadAdapter({
                ...OPTIONS,
                ...optionOverrides,
            });

            expect(
                adapter.createCandidate(
                    episode(episodeOverrides),
                    fallbackSeasonKey
                )
            ).toBeNull();
        }
    );
});
