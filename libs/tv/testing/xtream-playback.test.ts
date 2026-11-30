import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    createProvider,
    favoriteItems,
    ProviderTransport,
    resolveFavoriteMedia,
} from '@iptvnator/tv/data-access';
import { initialData, type Source } from '@iptvnator/tv/util';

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

test('an ordinary Xtream movie can use the format from details with a different date and the same TMDB ID', async () => {
    const transport = new ProviderTransport('https://backend.invalid');
    transport.request = async () => ({
        info: { tmdb_id: 17, releaseDate: '2021-01-01' },
        movie_data: { stream_id: 42, container_extension: 'mp4' },
    });
    const provider = createProvider(source, transport, async () => undefined);
    const item = {
        id: 'movie',
        sourceId: source.id,
        providerId: '42',
        kind: 'movie' as const,
        title: 'Synthetic movie',
        raw: { stream_id: 42, tmdb_id: 17, release_year: 2020 },
    };
    try {
        assert.match(
            (await provider.resolve(item, new AbortController().signal)).url,
            /\/42\.mp4$/
        );
    } finally {
        provider.dispose();
    }
});

for (const [label, catalogYear, infoTmdbId, savedYear, playable] of [
    ['sparse catalog', undefined, 17, undefined, true],
    ['catalog with a matching year', 2020, 17, undefined, true],
    ['catalog with an unrelated year', 2019, 17, undefined, false],
    ['conflicting detail TMDB IDs', undefined, 18, undefined, false],
    ['saved favorite with an unrelated year', undefined, 17, '2019', false],
] as const) {
    test(`Xtream reconciles dates from a single detail response for ${label}`, async () => {
        const transport = new ProviderTransport('https://backend.invalid');
        transport.request = async (_source, _route, { action }) => {
            if (action === 'get_vod_categories') return [];
            if (action === 'get_vod_streams')
                return [
                    {
                        stream_id: 42,
                        name: 'Synthetic movie',
                        release_year: catalogYear,
                    },
                ];
            assert.equal(action, 'get_vod_info');
            return {
                info: { tmdb_id: infoTmdbId, releaseDate: '2021-01-01' },
                movie_data: {
                    stream_id: 42,
                    container_extension: 'mp4',
                    tmdb_id: 17,
                    release_year: 2020,
                },
            };
        };
        const provider = createProvider(
            { ...source, libraryId: 'synthetic-library' },
            transport,
            async () => undefined
        );
        const signal = new AbortController().signal;
        try {
            const {
                items: [item],
            } = await provider.catalog('movie', '', 0, '', signal);
            if (savedYear)
                item.raw.localFavoriteHints = {
                    tmdbId: '17',
                    releaseYear: savedYear,
                };
            if (playable) {
                const detail = await provider.details(item, signal);
                assert.match(
                    (await provider.resolve(detail, signal)).url,
                    /\/42\.mp4$/
                );
                const [saved] = favoriteItems({
                    ...initialData(),
                    sources: [source],
                    favorites: [detail],
                });
                assert.match(
                    (await provider.resolve(saved, signal)).url,
                    /\/42\.mp4$/
                );
                const shared = resolveFavoriteMedia(
                    source,
                    {
                        scope: 'shared',
                        instanceId: 'synthetic-instance',
                        sourceId: 'synthetic-library',
                        sourceIncarnation: 'synthetic-incarnation',
                        content: {
                            provider: 'xtream',
                            kind: 'movie',
                            id: '42',
                        },
                    },
                    { tmdbId: '17', releaseYear: '2021' }
                );
                assert(shared);
                assert.match(
                    (await provider.resolve(shared, signal)).url,
                    /\/42\.mp4$/
                );
            } else {
                await assert.rejects(
                    provider.resolve(item, signal),
                    /no longer matches/
                );
            }
        } finally {
            provider.dispose();
        }
    });
}

for (const selection of [
    'catalog',
    'linked catalog',
    'linked catalog with explicit year',
    'saved',
    'saved without TMDB',
]) {
    test(`Xtream ${selection} playback reconciles the catalog and detail dates`, async () => {
        const transport = new ProviderTransport('https://backend.invalid');
        const saved = selection.startsWith('saved');
        const linked = selection.startsWith('linked');
        const hasCatalogYear =
            selection === 'linked catalog with explicit year';
        const tmdbId = selection === 'saved without TMDB' ? undefined : '17';
        let explicitYear: number | undefined;
        transport.request = async (_source, _route, { action }) =>
            action === 'get_vod_streams'
                ? [
                      {
                          stream_id: 42,
                          releaseDate: '2020-01-01',
                          release_year: explicitYear,
                      },
                  ]
                : {
                      info: { tmdb_id: tmdbId, releaseDate: '2021-01-01' },
                      movie_data: { stream_id: 42, container_extension: 'mp4' },
                  };
        const provider = createProvider(
            linked
                ? { ...source, libraryId: 'synthetic-library-source' }
                : source,
            transport,
            async () => undefined
        );
        const item = {
            id: 'movie',
            sourceId: source.id,
            providerId: '42',
            kind: 'movie' as const,
            title: 'Synthetic movie',
            raw: {
                stream_id: 42,
                releaseDate: '2020-01-01',
                ...(hasCatalogYear && { tmdb_id: 17, release_year: 2020 }),
                ...(linked && {
                    sharedFavoriteIncarnation: 'synthetic-linked-source',
                }),
                ...(saved && {
                    localFavoriteHints: { tmdbId, releaseYear: '2021' },
                }),
            },
        };
        try {
            assert.match(
                (await provider.resolve(item, new AbortController().signal))
                    .url,
                /\/42\.mp4$/
            );
            if (!tmdbId) {
                explicitYear = 2020;
                await assert.rejects(
                    provider.resolve(item, new AbortController().signal),
                    /no longer matches/
                );
            }
        } finally {
            provider.dispose();
        }
    });
}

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
