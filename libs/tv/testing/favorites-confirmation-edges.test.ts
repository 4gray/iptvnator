import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    favoriteItems,
    hasRetiredViewingSource,
    scopeFavoriteSelection,
    ProviderTransport,
    resolveFavoriteMedia,
    mediaFavoriteSnapshot,
    scopeViewingItems,
} from '@iptvnator/tv/data-access';
import {
    identity,
    initialData,
    recordProgress,
    xtreamMediaFavoriteHints,
    xtreamFavoriteIdentityConflicts,
    confirmsXtreamFavoriteIdentity,
    type Media,
    type Source,
} from '@iptvnator/tv/util';
const source: Source = {
    id: 'synthetic-source',
    provider: 'xtream',
    name: 'Synthetic portal',
    url: 'https://portal.example',
};
const movie: Media = {
    id: 'synthetic-movie',
    sourceId: source.id,
    providerId: '42',
    kind: 'movie',
    title: 'Synthetic selected movie',
    raw: { tmdb_id: 100, year: '2020', sharedFavoriteIncarnation: 'retired' },
};

for (const mismatch of ['tmdb', 'year', 'cached'] as const)
    test(`ordinary Xtream selections reject ${mismatch} identity contradictions in details`, async () => {
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async () => ({
            info: {
                tmdb_id: mismatch === 'tmdb' ? 200 : 100,
                year: mismatch === 'year' ? '2021' : '2020',
            },
            movie_data: {
                stream_id: 42,
                direct_source: 'https://media.example/replacement.mp4',
            },
        });
        const item =
            mismatch === 'cached'
                ? {
                      ...movie,
                      raw: {
                          ...movie.raw,
                          details: {
                              info: { tmdb_id: 200 },
                              movie_data: {
                                  stream_id: 42,
                                  container_extension: 'mp4',
                              },
                          },
                      },
                  }
                : movie;
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        await assert.rejects(
            provider.resolve(item, new AbortController().signal),
            /no longer matches|identity/i
        );
        if (mismatch !== 'cached') {
            await assert.rejects(
                provider.details(item, new AbortController().signal),
                /identity|matches/i
            );
            assert.deepEqual(
                mediaFavoriteSnapshot(item, {
                    provider: 'xtream',
                    kind: 'movie',
                    id: '42',
                }),
                { title: movie.title, tmdbId: '100', releaseYear: '2020' }
            );
        }
    });

for (const category of ['bad\u0001category', 'x'.repeat(129)]) {
    test('an invalid category preserves the shared Xtream title and identity', () => {
        const item = {
            ...movie,
            category,
            raw: { tmdb_id: 123, release_year: 1895 },
        };
        assert.deepEqual(
            mediaFavoriteSnapshot(item, {
                provider: 'xtream',
                kind: 'movie',
                id: '42',
            }),
            { title: movie.title, tmdbId: '123', releaseYear: '1895' }
        );
    });
}

test('a newly selected replacement catalog row keeps its own identity and checkpoint', async () => {
    const data = recordProgress(
        { ...initialData(), sources: [source] },
        { item: movie, seconds: 30, duration: 100, updated: 1 }
    );
    const [replacement] = scopeViewingItems(
        [
            {
                ...movie,
                title: 'Synthetic replacement movie',
                raw: { ...movie.raw, tmdb_id: 200 },
            },
        ],
        data
    );
    assert.notEqual(replacement.id, movie.id);
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async () => ({
        info: { tmdb_id: 200, year: '2020' },
        movie_data: {
            stream_id: 42,
            direct_source: 'https://media.example/replacement.mp4',
        },
    });
    const detail = await createProvider(
        source,
        transport,
        async () => undefined
    ).details(replacement, new AbortController().signal);
    assert.equal(xtreamMediaFavoriteHints(detail).tmdbId, '200');
    const saved = recordProgress(data, {
        item: detail,
        seconds: 40,
        duration: 100,
        updated: 2,
    });
    assert.equal(saved.positions[movie.id].seconds, 30);
    assert.equal(saved.positions[detail.id].seconds, 40);
});

test('replaying a legacy Xtream favorite binds its checkpoint to the verified source', async () => {
    const linked = { ...source, libraryId: 'synthetic-library' };
    const signal = new AbortController().signal;
    const movie: Media = {
        id: identity(linked, 'movie', '42'),
        sourceId: linked.id,
        providerId: '42',
        kind: 'movie',
        title: 'Synthetic original movie',
        raw: { stream_id: 42, container_extension: 'mp4' },
    };
    const library = {
        url: 'https://library.example',
        instanceId: 'synthetic-server',
        token: '',
        lastSync: 0,
        originals: {},
    };
    const context = {
        sourceId: linked.libraryId,
        provider: 'xtream' as const,
        sourceIncarnation: 'first',
    };
    const progress = { item: movie, seconds: 20, duration: 100, updated: 1 };
    const legacy = recordProgress(
        { ...initialData(), sources: [linked], favorites: [movie] },
        progress
    );
    const connected = {
        ...legacy,
        library,
        sharedFavoriteContexts: { [linked.libraryId]: context },
    };
    const selected = scopeFavoriteSelection(
        favoriteItems(connected)[0],
        connected
    );
    assert.equal(
        selected.raw.sharedFavoriteEditIncarnation,
        context.sourceIncarnation
    );
    assert.equal(hasRetiredViewingSource(selected, connected), false);
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async () => ({ movie_data: movie.raw });
    const provider = createProvider(linked, transport, async () => undefined);
    try {
        const detail = scopeFavoriteSelection(
            await provider.details(selected, signal),
            connected
        );
        assert.match((await provider.resolve(detail, signal)).url, /42\.mp4$/);
        const replayed = recordProgress(connected, {
            ...progress,
            item: detail,
            seconds: 35,
            updated: 2,
        });
        const replaced = {
            ...replayed,
            sharedFavoriteContexts: {
                [linked.libraryId]: {
                    ...context,
                    sourceIncarnation: 'replacement',
                },
            },
        };
        const replacement = scopeFavoriteSelection(
            { ...movie, title: 'Synthetic replacement movie' },
            replaced
        );
        assert.notEqual(replacement.id, movie.id);
        assert.equal(replaced.positions[replacement.id], undefined);
        const saved = replaced.positions[movie.id];
        assert.equal(saved.seconds, 35);
        assert.equal(
            saved.item.raw.sharedFavoriteIncarnation,
            context.sourceIncarnation
        );
        assert.equal(hasRetiredViewingSource(saved.item, replaced), true);
    } finally {
        provider.dispose();
    }
});

test('a compatible movie replay keeps its verified checkpoint incarnation on the original key', () => {
    const initial = { ...initialData(), sources: [source] };
    const saved = recordProgress(initial, {
        item: movie,
        seconds: 30,
        duration: 100,
        updated: 1,
    });
    const replay = {
        ...movie,
        raw: { ...movie.raw, sharedFavoriteIncarnation: null },
    };
    const next = recordProgress(saved, {
        item: replay,
        seconds: 40,
        duration: 100,
        updated: 2,
    });
    assert.equal(
        next.positions[movie.id].item.raw.sharedFavoriteIncarnation,
        'retired'
    );
    const replacement = {
        ...movie,
        raw: { ...movie.raw, sharedFavoriteIncarnation: 'replacement' },
    };
    assert.notEqual(scopeViewingItems([replacement], next)[0].id, movie.id);
});

test('zero-valued shared Xtream hints stay unknown and allow current provider metadata', async () => {
    const hints = { tmdbId: '0', releaseYear: '0000' };
    assert.equal(
        xtreamFavoriteIdentityConflicts(hints, {
            tmdbId: '100',
            releaseYear: '2020',
        }),
        false
    );
    assert.equal(
        confirmsXtreamFavoriteIdentity(hints, {
            tmdbId: '100',
            releaseYear: '2020',
        }),
        true
    );
    const item = resolveFavoriteMedia(
        source,
        {
            instanceId: 'synthetic-server',
            scope: 'shared',
            sourceId: 'synthetic-library',
            sourceIncarnation: 'first',
            content: { provider: 'xtream', kind: 'movie', id: '42' },
        },
        hints
    );
    assert(item);
    assert.deepEqual(xtreamMediaFavoriteHints(item), {
        tmdbId: undefined,
        releaseYear: undefined,
    });
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) =>
        params.action === 'get_vod_info'
            ? {
                  info: { tmdb_id: 100, year: '2020' },
                  movie_data: { stream_id: 42, container_extension: 'mp4' },
              }
            : [
                  {
                      stream_id: 42,
                      tmdb_id: 100,
                      year: '2020',
                      container_extension: 'mp4',
                  },
              ];
    assert.match(
        (
            await createProvider(
                source,
                transport,
                async () => undefined
            ).resolve(item, new AbortController().signal)
        ).url,
        /\/42\.mp4$/
    );
});

for (const tmdbId of [100, 200]) {
    test(`offline movie playback checks archived identity (TMDB ${tmdbId})`, async () => {
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async () => {
            throw new Error('Synthetic outage');
        };
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        const item = {
            ...movie,
            raw: {
                stream_id: 42,
                tmdb_id: 100,
                localFavoriteHints: { releaseYear: '1895' },
                localFavoriteDetails: {
                    info: { tmdb_id: tmdbId, releaseDate: '1895-12-28' },
                    movie_data: {
                        stream_id: 42,
                        direct_source: 'https://media.example/archive',
                    },
                },
            },
        };
        try {
            if (tmdbId === 100)
                assert.equal(
                    (await provider.resolve(item, new AbortController().signal))
                        .url,
                    'https://media.example/archive'
                );
            else
                await assert.rejects(
                    provider.resolve(item, new AbortController().signal),
                    /outage|identity|unavailable/i
                );
        } finally {
            provider.dispose();
        }
    });
}
