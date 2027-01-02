import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProvider, ProviderTransport } from '@iptvnator/tv/data-access';
import { identity, type Source, type Media } from '@iptvnator/tv/util';

const source: Source = {
    id: 'xtream',
    provider: 'xtream',
    name: 'Test',
    url: 'https://provider.invalid',
    username: 'user',
    password: 'password',
};
const direct = 'https://media.invalid/movie.mp4?token=fixture';
const movie = {
    stream_id: 42,
    container_extension: null,
    direct_source: direct,
};

for (const { label, raw, expectedRequests } of [
    {
        label: 'loaded details with a playable catalog row',
        raw: {
            stream_id: 42,
            container_extension: 'mp4',
            details: { movie_data: movie },
        },
        expectedRequests: 0,
    },
    {
        label: 'loaded details without a catalog format',
        raw: { stream_id: 42, details: { movie_data: movie } },
        expectedRequests: 0,
    },
    { label: 'catalog', raw: movie, expectedRequests: 0 },
    { label: 'fresh details', raw: { stream_id: 42 }, expectedRequests: 1 },
]) {
    test(`Xtream resolves a direct-only movie from ${label}`, async () => {
        let requests = 0;
        class Transport extends ProviderTransport {
            async request() {
                requests++;
                return { movie_data: movie };
            }
        }
        const provider = createProvider(
            source,
            new Transport('https://backend.invalid'),
            async () => undefined
        );
        const item = {
            id: 'movie',
            sourceId: source.id,
            providerId: '42',
            kind: 'movie' as const,
            title: 'Movie',
            raw,
        };
        assert.equal(
            (await provider.resolve(item, new AbortController().signal)).url,
            direct
        );
        assert.equal(requests, expectedRequests);
    });
}

const parent: Media = {
    id: identity(source, 'series', '123'),
    providerId: '123',
    sourceId: source.id,
    kind: 'series',
    title: 'Synthetic series',
    raw: {},
};
const restoredEpisode: Media = {
    id: identity(source, 'episode', '123:1:42'),
    providerId: '42',
    sourceId: source.id,
    kind: 'episode',
    parentId: parent.id,
    season: 1,
    episode: 2,
    title: 'Synthetic episode',
    raw: { retained: true },
};
const exactEpisode = {
    id: '42',
    season: 1,
    episode_num: 2,
    container_extension: 'mkv',
};
const otherEpisode = {
    id: '99',
    season: 1,
    episode_num: 1,
    container_extension: 'mp4',
};
const episodeResponse = {
    episodes: {
        '1': [otherEpisode, exactEpisode],
        '2': [{ ...exactEpisode, season: 2, container_extension: 'mp4' }],
    },
};

function episodeProvider(reply?: () => unknown) {
    const requests: Record<string, unknown>[] = [];
    class Transport extends ProviderTransport {
        async request(
            _source: Source,
            _route: string,
            params: Record<string, unknown>
        ) {
            requests.push(params);
            return reply ? reply() : episodeResponse;
        }
    }
    return {
        requests,
        provider: createProvider(
            source,
            new Transport('https://backend.invalid'),
            async () => undefined
        ),
    };
}

for (const withSnapshot of [true, false]) {
    test(
        'restored episode resolves the exact series format with parent snapshot: ' +
            withSnapshot,
        async () => {
            const { provider, requests } = episodeProvider();
            const episode = {
                ...restoredEpisode,
                ...(withSnapshot
                    ? {
                          parentSeries: {
                              ...parent,
                              raw: {
                                  details: {
                                      episodes: {
                                          '1': [
                                              {
                                                  ...exactEpisode,
                                                  container_extension: 'stale',
                                              },
                                          ],
                                      },
                                  },
                              },
                          },
                      }
                    : {}),
            };
            const resolved = await provider.resolve(
                episode,
                new AbortController().signal
            );
            assert.equal(
                resolved.url,
                'https://provider.invalid/series/user/password/42.mkv'
            );
            assert.equal(resolved.media?.id, episode.id);
            assert.equal(resolved.media?.raw.container_extension, 'mkv');
            assert.equal(resolved.media?.raw.retained, true);
            assert.equal(
                restoredEpisode.raw.container_extension,
                undefined,
                'do not mutate saved progress'
            );
            assert.equal(requests.length, 1);
            assert.equal(requests[0].action, 'get_series_info');
            assert.equal(requests[0].series_id, '123');
            assert.ok(resolved.media);
            await provider.resolve(
                resolved.media,
                new AbortController().signal
            );
            assert.equal(
                requests.length,
                1,
                'confirmed metadata can be reused without a fresh fetch'
            );
        }
    );
}

test('known valid episode format remains a no-request path; invalid format is repaired from the provider', async () => {
    const { provider, requests } = episodeProvider();
    assert.equal(
        (
            await provider.resolve(
                { ...restoredEpisode, raw: { container_extension: 'mp4' } },
                new AbortController().signal
            )
        ).url,
        'https://provider.invalid/series/user/password/42.mp4'
    );
    assert.equal(requests.length, 0);
    assert.equal(
        (
            await provider.resolve(
                { ...restoredEpisode, raw: { container_extension: '../bad' } },
                new AbortController().signal
            )
        ).url,
        'https://provider.invalid/series/user/password/42.mkv'
    );
    assert.equal(requests.length, 1);
});

test('restored episode rejects a missing or cross-source parent before requesting details', async () => {
    const { provider, requests } = episodeProvider();
    for (const item of [
        { ...restoredEpisode, parentId: undefined },
        {
            ...restoredEpisode,
            parentId: identity({ ...source, id: 'other' }, 'series', '123'),
        },
        { ...restoredEpisode, parentId: identity(source, 'series', '987') },
    ]) {
        await assert.rejects(
            provider.resolve(item, new AbortController().signal),
            /verified series identity/
        );
    }
    assert.equal(requests.length, 0);
});

test('restored episode rejects a missing exact episode, missing format or conflicting formats', async () => {
    for (const reply of [
        { episodes: { '2': [exactEpisode] } },
        { episodes: { '1': [{ ...exactEpisode, container_extension: true }] } },
        {
            episodes: {
                '1': [{ ...exactEpisode, container_extension: undefined }],
            },
        },
        {
            episodes: {
                '1': [
                    exactEpisode,
                    { ...exactEpisode, container_extension: 'mp4' },
                ],
            },
        },
    ]) {
        const { provider } = episodeProvider(() => reply);
        await assert.rejects(
            provider.resolve(restoredEpisode, new AbortController().signal),
            /saved episode format/
        );
    }
});

test('restored episode resolution rejects after an abort even when the provider answers', async () => {
    let finish!: (value: unknown) => void;
    const { provider } = episodeProvider(
        () =>
            new Promise((resolve) => {
                finish = resolve;
            })
    );
    const abort = new AbortController();
    const resolving = provider.resolve(restoredEpisode, abort.signal);
    const rejected = assert.rejects(resolving, { name: 'AbortError' });
    await Promise.resolve();
    abort.abort();
    if (finish) finish(episodeResponse);
    await rejected;
});

for (const { formats, preferred, alternatives, hlsOnly } of [
    { formats: ['m3u8', 'ts'], preferred: 'm3u8', alternatives: true },
    { formats: ['ts', 'm3u8'], preferred: 'm3u8', alternatives: true },
    { formats: [' TS ', ' M3U8 '], preferred: 'm3u8', alternatives: true },
    { formats: [' M3U8 '], preferred: 'm3u8', hlsOnly: true },
    { formats: ['rtmp', ' TS '], preferred: 'ts', alternatives: false },
    { formats: ['ts'], preferred: 'ts', alternatives: false },
    { formats: ['TS', 'ts'], preferred: 'ts', alternatives: false },
    { formats: [], preferred: 'm3u8', alternatives: false },
    { formats: ['rtmp', '../unsafe'], preferred: 'm3u8', alternatives: false },
    { formats: 'ts', preferred: 'm3u8', alternatives: false },
    { formats: [null, 1, 'ts'], preferred: 'ts', alternatives: false },
]) {
    test(`live transport variants only use exact provider advertisement ${JSON.stringify(formats)}`, async () => {
        class Transport extends ProviderTransport {
            async request() {
                return {
                    user_info: {
                        auth: 1,
                        status: 'Active',
                        allowed_output_formats: formats,
                    },
                };
            }
        }
        const provider = createProvider(
            source,
            new Transport('https://backend.invalid'),
            async () => undefined
        );
        const signal = new AbortController().signal;
        const item: Media = {
            id: identity(source, 'live', '42'),
            sourceId: source.id,
            providerId: '42',
            kind: 'live',
            title: 'Synthetic live',
            raw: {
                stream_id: 42,
                id: 99,
                container_extension: 'mp4',
                direct_source: 'https://unused.invalid/channel',
            },
        };
        await provider.connect(signal);
        const resolved = await provider.resolve(item, signal);
        assert.equal(
            resolved.url,
            `https://provider.invalid/live/user/password/42.${preferred}`
        );
        if (alternatives)
            assert.deepEqual(resolved.liveVariants, [
                {
                    format: 'm3u8',
                    url: 'https://provider.invalid/live/user/password/42.m3u8',
                },
                {
                    format: 'ts',
                    url: 'https://provider.invalid/live/user/password/42.ts',
                },
            ]);
        else if (hlsOnly)
            assert.deepEqual(resolved.liveVariants, [
                { format: 'm3u8', url: resolved.url },
            ]);
        else assert.equal(resolved.liveVariants, undefined);
        provider.dispose();
    });
}
