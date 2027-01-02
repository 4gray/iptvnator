import { TmdbApiClient } from './tmdb-api-client';
import { tmdbPosterUrl } from './tmdb-config';
import { TmdbIdResolver } from './tmdb-id-resolver';
import { buildSearchLookupKey } from './tmdb-matcher';
import { TmdbMemoryCache } from './tmdb-memory-cache';
import { TmdbMetadataClient } from './tmdb-metadata-client';

const movie = {
    id: 603,
    title: 'The Matrix',
    release_dates: { results: [] },
    images: { logos: [] },
    release_date: '1999-03-30',
    overview: 'Overview',
    original_language: 'en',
};
const runtime = {
    isEnabled: () => true,
    apiKey: () => 'test-key',
    language: () => 'en-US',
    appLanguage: () => 'en',
};
function client(signal?: AbortSignal, cache = new TmdbMemoryCache()) {
    const api = new TmdbApiClient(signal);
    return new TmdbMetadataClient(
        runtime,
        api,
        cache,
        new TmdbIdResolver(runtime, api, cache)
    );
}
afterEach(() => vi.restoreAllMocks());

it('retries an English provider title in English when localized and original names cannot corroborate it', async () => {
    const requests: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = new URL(String(input));
        requests.push(`${url.pathname}:${url.searchParams.get('language')}`);
        if (url.pathname.includes('/search/'))
            return Response.json({
                results: [
                    {
                        id: 127865,
                        name:
                            url.searchParams.get('language') === 'en-US'
                                ? 'The Chestnut Man'
                                : 'Каштановый человечек',
                        original_name: 'Kastanjemanden',
                        first_air_date: '2021-09-29',
                    },
                ],
            });
        return Response.json({
            id: 127865,
            name: 'Каштановый человечек',
            overview: 'Russian plot',
            original_language: 'ru',
            content_ratings: { results: [] },
            images: { logos: [] },
        });
    });
    const api = new TmdbApiClient();
    const cache = new TmdbMemoryCache();
    const russian = {
        ...runtime,
        appLanguage: () => 'ru',
        language: () => 'ru-RU',
    };
    const metadata = new TmdbMetadataClient(
        russian,
        api,
        cache,
        new TmdbIdResolver(russian, api, cache)
    );
    expect(
        (await metadata.enrichTv({ title: 'The Chestnut Man s02', year: 2026 }))
            ?.id
    ).toBe(127865);
    expect(requests).toEqual([
        '/3/search/tv:ru-RU',
        '/3/search/tv:en-US',
        '/3/tv/127865:ru-RU',
    ]);
    await metadata.enrichTv({ title: 'The Chestnut Man s02', year: 2026 });
    expect(requests).toHaveLength(3);
});

it('recovers dead provider IDs, caches confident searches and reuses detail metadata', async () => {
    const requests: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = new URL(String(input));
        requests.push(url.pathname);
        if (url.pathname === '/3/movie/999')
            return new Response('', { status: 404 });
        return Response.json(
            url.pathname.includes('/search/') ? { results: [movie] } : movie
        );
    });
    const metadata = client();
    const query = { tmdbId: 999, title: 'The Matrix (1999)', year: 1999 };
    expect(await metadata.enrichMovie(query)).toEqual(movie);
    expect(await metadata.enrichMovie(query)).toEqual(movie);
    expect(requests).toEqual([
        '/3/movie/999',
        '/3/search/movie',
        '/3/movie/603',
    ]);
});
it('does not replace a provider ID after an authentication or rate-limit failure', async () => {
    const fetch = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(new Response('', { status: 429 }));
    expect(
        await client().enrichMovie({
            tmdbId: 603,
            title: 'The Matrix',
            year: 1999,
        })
    ).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
});
it.each([200, 404, 503])(
    'searches for a replacement to a confirmed ID only after a 404 (%i)',
    async (status) => {
        const original = {
            id: 910001,
            title: 'Synthetic Original',
            release_date: '1998-01-01',
            release_dates: { results: [] },
            images: { logos: [] },
        };
        const replacement = {
            ...original,
            id: 910002,
            title: 'Synthetic Local Title',
            release_date: '2025-01-01',
        };
        const paths: string[] = [];
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
            const url = new URL(String(input));
            paths.push(url.pathname);
            if (url.pathname.endsWith(`/${original.id}`)) {
                return status === 200
                    ? Response.json(original)
                    : new Response('', { status });
            }
            return Response.json(
                url.pathname.includes('/search/')
                    ? { results: [replacement] }
                    : replacement
            );
        });
        const cache = new TmdbMemoryCache();
        const metadata = client(undefined, cache);
        const query = {
            confirmedTmdbId: original.id,
            title: replacement.title,
            year: 2025,
        };
        if (status === 404) {
            await cache.set({
                mediaType: 'movie',
                lookupKey: buildSearchLookupKey(query.title, query.year),
                language: 'en-US',
                tmdbId: original.id,
                payload: null,
            });
        }
        const expected =
            status === 200 ? original : status === 404 ? replacement : null;
        expect(await metadata.enrichMovie(query)).toEqual(expected);
        if (status === 404) {
            expect(await metadata.enrichMovie(query)).toEqual(expected);
            expect(paths).toEqual([
                '/3/movie/910001',
                '/3/search/movie',
                '/3/movie/910002',
            ]);
        } else {
            expect(paths).toEqual(['/3/movie/910001']);
        }
    }
);

it('refreshes detail metadata only when its cached poster matches the failed URL', async () => {
    const first = {
        id: 910010,
        title: 'Synthetic Poster',
        poster_path: '/synthetic-old.jpg',
        release_dates: { results: [] },
        images: { logos: [] },
    };
    const replacement = { ...first, poster_path: '/synthetic-new.jpg' };
    const fetch = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(Response.json(first))
        .mockResolvedValueOnce(Response.json(replacement));
    const metadata = client();
    const query = { title: first.title, confirmedTmdbId: first.id };
    expect(await metadata.enrichMovie(query)).toEqual(first);
    expect(
        await metadata.enrichMovie({
            ...query,
            failedPosterUrls: [tmdbPosterUrl('/synthetic-unrelated.jpg')!],
        })
    ).toEqual(first);
    expect(fetch).toHaveBeenCalledTimes(1);

    const failedPosterUrl = tmdbPosterUrl(first.poster_path)!;
    expect(
        await metadata.getDetailsForMatch('movie', first.id, {
            failedPosterUrls: [
                tmdbPosterUrl('/synthetic-second-failure.jpg')!,
                failedPosterUrl,
            ],
        })
    ).toEqual(replacement);
    expect(await metadata.enrichMovie(query)).toEqual(replacement);
    expect(fetch).toHaveBeenCalledTimes(2);
});

it('refreshes cached posterless details when a card retries', async () => {
    const first = {
        id: 910010,
        title: 'Synthetic Poster',
        poster_path: null,
        release_dates: { results: [] },
        images: { logos: [] },
    };
    const replacement = { ...first, poster_path: '/synthetic-new.jpg' };
    const fetch = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(Response.json(first))
        .mockResolvedValueOnce(Response.json(replacement));
    const metadata = client();
    const query = { title: first.title, confirmedTmdbId: first.id };
    expect(await metadata.enrichMovie(query)).toEqual(first);
    expect(await metadata.enrichMovie(query)).toEqual(first);
    expect(fetch).toHaveBeenCalledTimes(1);

    const retry = { ...query, retryMissingPoster: true };
    expect(await metadata.enrichMovie(retry)).toEqual(replacement);
    expect(await metadata.enrichMovie(retry)).toEqual(replacement);
    expect(fetch).toHaveBeenCalledTimes(2);
});

it.each([
    [404, false, false],
    [503, false, false],
    [404, true, false],
    [503, true, false],
    [404, false, true],
    [503, false, true],
] as const)(
    'refreshes cached title matches on 404 (status: %i, provider id: %s, first poster: %s)',
    async (status, withProviderId, firstPoster) => {
        const replacement = {
            id: 910012,
            title: 'Synthetic Replacement',
            release_date: '2025-01-01',
            release_dates: { results: [] },
            images: { logos: [] },
        };
        const removed = { ...replacement, id: 910011 };
        const contradicted = {
            ...replacement,
            id: 910010,
            title: 'Synthetic Different Film',
            release_date: '1998-01-01',
        };
        const query = {
            title: replacement.title,
            year: 2025,
            ...(!firstPoster && {
                failedPosterUrls: [tmdbPosterUrl('/synthetic-removed.jpg')!],
            }),
            ...(withProviderId && { tmdbId: contradicted.id }),
        };
        const cache = new TmdbMemoryCache();
        await cache.set({
            mediaType: 'movie',
            lookupKey: buildSearchLookupKey(query.title, query.year),
            language: 'en-US',
            tmdbId: removed.id,
            payload: null,
        });
        const paths: string[] = [];
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
            const { pathname } = new URL(String(input));
            paths.push(pathname);
            if (pathname.endsWith(`/${contradicted.id}`))
                return Response.json(contradicted);
            if (pathname.endsWith(`/${removed.id}`))
                return new Response('', { status });
            return Response.json(
                pathname.includes('/search/')
                    ? { results: [removed, replacement] }
                    : replacement
            );
        });
        const metadata = client(undefined, cache);
        const initialRequests = withProviderId
            ? ['/3/movie/910010', '/3/movie/910011']
            : ['/3/movie/910011'];
        if (status === 404) {
            expect(await metadata.enrichMovie(query)).toEqual(replacement);
            expect(await metadata.enrichMovie(query)).toEqual(replacement);
            expect(paths).toEqual([
                ...initialRequests,
                '/3/search/movie',
                '/3/movie/910012',
            ]);
        } else {
            expect(await metadata.enrichMovie(query)).toEqual(
                withProviderId ? contradicted : null
            );
            expect(paths).toEqual(initialRequests);
        }
    }
);
it.each([false, true])(
    'resolves a tied title after a confirmed deletion (preexisting miss: %s)',
    async (cachedMiss) => {
        const query = { title: 'Synthetic Film', year: 2025 };
        const removed = {
            id: 910011,
            title: query.title,
            release_date: '2025-01-01',
        };
        const available = {
            ...removed,
            id: 910012,
            release_dates: { results: [] },
            images: { logos: [] },
        };
        const cache = new TmdbMemoryCache();
        if (cachedMiss) {
            await cache.set({
                mediaType: 'movie',
                lookupKey: buildSearchLookupKey(query.title, query.year),
                language: 'en-US',
                tmdbId: null,
                payload: null,
            });
        }
        const resolver = new TmdbIdResolver(
            runtime,
            new TmdbApiClient(),
            cache
        );
        await resolver.rememberBadProviderId('movie', removed.id);
        const requests: string[] = [];
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
            const { pathname } = new URL(String(input));
            requests.push(pathname);
            return Response.json(
                pathname.includes('/search/')
                    ? { results: [removed, available] }
                    : available
            );
        });
        const request = cachedMiss ? { ...query, tmdbId: removed.id } : query;
        const metadata = client(undefined, cache);
        expect(await metadata.enrichMovie(request)).toEqual(available);
        expect(await metadata.enrichMovie(request)).toEqual(available);
        expect(requests).toEqual(['/3/search/movie', '/3/movie/910012']);
    }
);
it('skips two previously deleted search matches on later lookups', async () => {
    const query = { title: 'Synthetic Film', year: 2025 };
    const deleted = [
        { id: 910011, title: query.title, release_date: '2025-01-01' },
        { id: 910012, title: query.title, release_date: '2024-01-01' },
    ];
    const cache = new TmdbMemoryCache();
    const paths: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const { pathname } = new URL(String(input));
        paths.push(pathname);
        return pathname.includes('/search/')
            ? Response.json({ results: deleted })
            : new Response('', { status: 404 });
    });
    expect(await client(undefined, cache).enrichMovie(query)).toBeNull();
    const expectedDetails = ['/3/movie/910011', '/3/movie/910012'];
    expect(paths.filter((path) => !path.includes('/search/'))).toEqual(
        expectedDetails
    );
    expect(await client(undefined, cache).enrichMovie(query)).toBeNull();
    const requests = paths.length;
    expect(await client(undefined, cache).enrichMovie(query)).toBeNull();
    expect(paths).toHaveLength(requests);
    expect(paths.filter((path) => !path.includes('/search/'))).toEqual(
        expectedDetails
    );
});
it('sends v3 keys and v4 read tokens through their documented authentication channels', async () => {
    const fetch = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => Response.json({}));
    const api = new TmdbApiClient();
    expect(await api.validateApiKey('v3-key')).toBe(true);
    const first = fetch.mock.calls[0];
    expect(new URL(String(first[0])).searchParams.get('api_key')).toBe(
        'v3-key'
    );
    expect(first[1]?.headers).not.toHaveProperty('authorization');
    expect(await api.validateApiKey('eyJ.fake-read-token')).toBe(true);
    const second = fetch.mock.calls[1];
    expect(new URL(String(second[0])).searchParams.has('api_key')).toBe(false);
    expect(second[1]?.headers).toHaveProperty(
        'authorization',
        'Bearer eyJ.fake-read-token'
    );
});
it('passes caller cancellation to fetch and does not launch follow-up searches after abort', async () => {
    const abort = new AbortController();
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(
        (_input, init) =>
            new Promise((_resolve, reject) => {
                expect(init?.signal).toBe(abort.signal);
                init?.signal?.addEventListener('abort', () =>
                    reject(new Error('aborted'))
                );
                abort.abort();
            })
    );
    expect(
        await client(abort.signal).enrichMovie({
            tmdbId: 603,
            title: 'The Matrix',
        })
    ).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
});
it('keeps a bounded LRU cache with language/type separation and expiry', async () => {
    const cache = new TmdbMemoryCache(2);
    const entry = {
        mediaType: 'movie' as const,
        lookupKey: 'id:1',
        language: 'en-US',
        tmdbId: 1,
        payload: '{}',
    };
    await cache.set(entry);
    await cache.set({ ...entry, language: 'de-DE' });
    expect(cache.isFresh(await cache.get('movie', 'id:1', 'en-US'), 1000)).toBe(
        true
    );
    await cache.set({ ...entry, mediaType: 'tv' });
    expect(await cache.get('movie', 'id:1', 'de-DE')).toBeNull();
    expect(await cache.get('tv', 'id:1', 'en-US')).not.toBeNull();
    expect(cache.isFresh({ ...entry, fetchedAt: '2000-01-01' }, 1000)).toBe(
        false
    );
});
