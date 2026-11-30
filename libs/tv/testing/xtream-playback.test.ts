import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    createProvider,
    favoriteItems,
    mediaFavoriteSnapshot,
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

test('a date-valued catalog release_year takes precedence over a numeric year hint', async () => {
    const transport = new ProviderTransport('https://backend.invalid');
    transport.request = async () => ({
        info: { tmdb_id: 17, releasedate: '2021-01-01' },
        movie_data: { stream_id: 42, container_extension: 'mp4' },
    });
    const provider = createProvider(source, transport, async () => undefined);
    const item = {
        id: 'movie',
        sourceId: source.id,
        providerId: '42',
        kind: 'movie' as const,
        title: 'Synthetic movie',
        year: '2020',
        raw: { stream_id: 42, release_year: '2020-01-01', year: '2019' },
    };
    try {
        const result = await provider.resolve(
            item,
            new AbortController().signal
        );
        assert.match(result.url, /\/42\.mp4$/);
        const snapshot = mediaFavoriteSnapshot(item, {
            provider: 'xtream',
            kind: 'movie',
            id: '42',
        });
        assert.equal(snapshot.releaseYear, undefined);
    } finally {
        provider.dispose();
    }
});

const detailDateCases: {
    label: string;
    catalog?: Record<string, unknown>;
    movieData?: Record<string, unknown>;
    topLevel?: Record<string, unknown>;
    infoTmdbId?: number;
    info?: Record<string, unknown>;
    savedYear?: string;
    error?: RegExp;
    catalogPlayback?: boolean;
}[] = [
    { label: 'sparse catalog' },
    { label: 'catalog with a matching year', catalog: { release_year: 2020 } },
    {
        label: 'top-level playback fields',
        movieData: { stream_id: undefined, container_extension: undefined },
        topLevel: { stream_id: 42, container_extension: 'mp4' },
    },
    {
        label: 'TMDB ID only in info with a sparse catalog',
        movieData: { tmdb_id: undefined },
    },
    {
        label: 'TMDB ID in catalog and info',
        catalog: { tmdb_id: 17, release_year: 2020 },
        movieData: { tmdb_id: undefined },
    },
    {
        label: 'alternate year at the top level',
        topLevel: { release_year: 2018 },
    },
    {
        label: 'playback format supplied only by the catalog',
        catalog: {
            tmdb_id: 17,
            release_year: 2020,
            container_extension: 'mp4',
        },
        movieData: { tmdb_id: undefined, container_extension: undefined },
        catalogPlayback: true,
    },
    {
        label: 'catalog-only playback format without a catalog TMDB ID',
        catalog: { year: 2020, container_extension: 'mp4' },
        movieData: { tmdb_id: undefined, container_extension: undefined },
        catalogPlayback: true,
    },
    {
        label: 'alternate dates within info with a catalog-only format',
        catalog: { tmdb_id: 17, year: 2020, container_extension: 'mp4' },
        movieData: {
            container_extension: undefined,
            tmdb_id: undefined,
            release_year: undefined,
        },
        info: { year: 2021, releasedate: '2020-01-01' },
        catalogPlayback: true,
    },
    {
        label: 'catalog with an unrelated year',
        catalog: { release_year: 2019 },
        error: /no longer matches/,
    },
    {
        label: 'conflicting detail TMDB IDs',
        infoTmdbId: 18,
        error: /no longer matches/,
    },
    {
        label: 'conflicting detail stream IDs',
        topLevel: { stream_id: 43, container_extension: 'mp4' },
        error: /no complete stream/,
    },
    {
        label: 'saved favorite with an unrelated year',
        savedYear: '2019',
        error: /no longer matches/,
    },
];

for (const {
    label,
    catalog,
    movieData,
    topLevel,
    infoTmdbId = 17,
    info,
    savedYear,
    error,
    catalogPlayback,
} of detailDateCases) {
    test(`Xtream reconciles dates from a single detail response for ${label}`, async () => {
        const transport = new ProviderTransport('https://backend.invalid');
        let unavailable = false;
        let currentCatalog = catalog;
        transport.request = async (_source, _route, { action }) => {
            if (unavailable) throw new Error('Synthetic provider outage');
            if (action === 'get_vod_categories') return [];
            if (action === 'get_vod_streams')
                return [
                    {
                        stream_id: 42,
                        name: 'Synthetic movie',
                        ...currentCatalog,
                    },
                ];
            assert.equal(action, 'get_vod_info');
            return {
                ...topLevel,
                info: {
                    tmdb_id: infoTmdbId,
                    releaseDate: '2021-01-01',
                    ...info,
                },
                movie_data: {
                    stream_id: 42,
                    container_extension: 'mp4',
                    tmdb_id: 17,
                    release_year: 2020,
                    ...movieData,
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
            if (error) {
                await assert.rejects(provider.resolve(item, signal), error);
            } else {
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
                if (catalogPlayback && !catalog?.tmdb_id) {
                    await assert.rejects(
                        provider.resolve(shared, signal),
                        /no complete stream/
                    );
                } else {
                    assert.match(
                        (await provider.resolve(shared, signal)).url,
                        /\/42\.mp4$/
                    );
                }
                if (catalogPlayback) {
                    unavailable = true;
                    assert.match(
                        (await provider.resolve(saved, signal)).url,
                        /\/42\.mp4$/
                    );
                    unavailable = false;
                    for (const replacement of [
                        { release_year: 2019 },
                        { tmdb_id: 18 },
                    ]) {
                        currentCatalog = { ...catalog, ...replacement };
                        await assert.rejects(
                            provider.resolve(saved, signal),
                            /no longer matches/
                        );
                    }
                }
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
