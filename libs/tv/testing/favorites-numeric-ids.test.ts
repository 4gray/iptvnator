import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    mediaFavoriteReference,
    ProviderTransport,
    queueFavorite,
    resolveFavoriteMedia,
    scopeFavoriteSelection,
    scopeViewingItems,
    sharedFavoriteMedia,
} from '@iptvnator/tv/data-access';
import {
    continueWatching,
    identity,
    initialData,
    recordProgress,
    seriesListKey,
    withSeriesContext,
    findEpisode,
    nextEpisode,
    seriesAction,
    sameSeriesIdentity,
    type Media,
    type Source,
} from '@iptvnator/tv/util';

test('padded Xtream episode IDs retain progress when numbering is missing', async () => {
    const parent = resolveFavoriteMedia(
        source,
        {
            instanceId: 'synthetic-instance',
            scope: 'shared',
            sourceId: 'synthetic-library',
            sourceIncarnation: 'first',
            content: { provider: 'xtream', kind: 'series', id: '42' },
        },
        { tmdbId: '100' }
    );
    assert(parent);
    const signal = new AbortController().signal;
    const transport = new ProviderTransport('https://backend.example');
    let streamId: string | number = '0071';
    transport.request = async () => ({
        info: { tmdb_id: 100 },
        episodes: { 1: [{ id: streamId, container_extension: 'mp4' }] },
    });
    const initial = createProvider(source, transport, async () => undefined);
    const [saved] = await initial
        .episodes(parent, signal)
        .finally(() => initial.dispose());
    assert.equal(saved.episode, undefined);
    const data = recordProgress(
        { ...initialData(), sources: [source] },
        { item: saved, seconds: 30, duration: 100, updated: 1 }
    );
    streamId = 71;
    const current = createProvider(source, transport, async () => undefined);
    try {
        const [supplied] = await current.episodes(parent, signal);
        assert.equal(supplied.providerId, '71');
        const [selected] = scopeViewingItems([supplied], data);
        assert.equal(selected.id, saved.id);
        assert.equal(data.positions[selected.id]?.seconds, 30);
        assert.equal(findEpisode(saved, [supplied], 'xtream'), supplied);
        const resolved = await current.resolve(saved, signal);
        assert.match(resolved.url, /\/71\.mp4$/);
        assert.equal(resolved.item?.id, saved.id);
    } finally {
        current.dispose();
    }
});

test('padded Xtream parent aliases share one Home continuation without changing stored episode keys', () => {
    const parent: Media = {
        id: identity(source, 'series', '0042'),
        sourceId: source.id,
        providerId: '0042',
        kind: 'series',
        title: 'Synthetic series',
        raw: { tmdb_id: 100 },
    };
    const alias = {
        ...parent,
        id: identity(source, 'series', '42'),
        providerId: '42',
    };
    const episode = (id: string, parent: Media) =>
        withSeriesContext(
            {
                id,
                sourceId: source.id,
                providerId: '71',
                kind: 'episode',
                parentId: parent.id,
                title: 'Synthetic episode',
                season: 1,
                episode: 1,
                raw: {},
            },
            parent
        );
    const first = episode('synthetic-first-episode', parent);
    const second = episode('synthetic-second-episode', alias);
    let data = recordProgress(
        { ...initialData(), sources: [source] },
        { item: first, seconds: 40, duration: 100, updated: 1 }
    );
    data = recordProgress(data, {
        item: second,
        seconds: 50,
        duration: 100,
        updated: 2,
    });
    assert.equal(
        seriesListKey(parent, parent, data),
        seriesListKey(alias, alias, data)
    );
    assert.equal(continueWatching(data).length, 1);
    assert.deepEqual(
        Object.keys(data.positions).sort(),
        [first.id, second.id].sort()
    );
});

const source: Source = {
    id: 'synthetic-source',
    libraryId: 'synthetic-library',
    name: 'Synthetic portal',
    provider: 'xtream',
    url: 'https://portal.example',
    username: 'synthetic-user',
    password: 'synthetic-password',
};
const scope = {
    instanceId: 'synthetic-instance',
    scope: 'shared' as const,
    sourceId: 'synthetic-library',
    sourceIncarnation: 'first',
};

test('canonical shared parents retain episode progress saved under a padded catalog parent', () => {
    const parent: Media = {
        id: identity(source, 'series', '0042'),
        sourceId: source.id,
        providerId: '0042',
        kind: 'series',
        title: 'Synthetic series',
        raw: { tmdb_id: 100 },
    };
    const shared = resolveFavoriteMedia(
        source,
        { ...scope, content: { provider: 'xtream', kind: 'series', id: '42' } },
        { tmdbId: '100' }
    )!;
    const episode = (parent: Media, id: string, number = 1) =>
        withSeriesContext(
            {
                id,
                sourceId: source.id,
                providerId: String(70 + number),
                kind: 'episode',
                title: 'Synthetic episode',
                parentId: parent.id,
                season: 1,
                episode: number,
                raw: {},
            },
            parent
        );
    const old = episode(parent, 'synthetic-original-episode');
    const data = recordProgress(
        { ...initialData(), sources: [source] },
        { item: old, seconds: 75, duration: 300, updated: 1 }
    );
    const [fresh] = scopeViewingItems(
        [episode(shared, 'synthetic-incoming-episode')],
        data
    );
    assert.equal(fresh.id, old.id);
    assert.equal(findEpisode(old, [fresh], 'xtream'), fresh);
    assert.equal(seriesAction(shared, [fresh], data)?.kind, 'resume');
    assert.equal(seriesAction(shared, [fresh], data)?.progress?.seconds, 75);
    const next = episode(shared, 'synthetic-next-episode', 2);
    assert.equal(nextEpisode(old, [fresh, next], 'xtream'), next);
    assert.equal(sameSeriesIdentity(parent, shared, 'stalker'), false);
    assert.deepEqual(Object.keys(data.positions), [old.id]);
});

test('a conflicting padded series alias revokes verified episode objects for the canonical parent', async () => {
    const transport = new ProviderTransport('https://backend.example');
    let tmdb_id = 100;
    transport.request = async () => ({
        info: { tmdb_id },
        episodes: {
            1: [
                {
                    id: 71,
                    season: 1,
                    episode_num: 1,
                    container_extension: 'mp4',
                },
            ],
        },
    });
    const provider = createProvider(source, transport, async () => undefined);
    const item = resolveFavoriteMedia(
        source,
        { ...scope, content: { provider: 'xtream', kind: 'series', id: '42' } },
        { tmdbId: '100' }
    )!;
    try {
        const detail = await provider.details(
            item,
            new AbortController().signal
        );
        const [episode] = await provider.episodes(
            detail,
            new AbortController().signal
        );
        tmdb_id = 200;
        await provider.details(
            {
                ...item,
                id: identity(source, 'series', '0042'),
                providerId: '0042',
            },
            new AbortController().signal
        );
        await assert.rejects(
            provider.resolve(episode, new AbortController().signal),
            /matches|identity|unavailable/i
        );
    } finally {
        provider.dispose();
    }
});
for (const kind of ['live', 'movie', 'series'] as const)
    test(`zero-padded Xtream ${kind} IDs use portable wire identity and preserve local catalog keys`, async () => {
        const transport = new ProviderTransport('https://backend.example');
        const row = {
            stream_id: '0042',
            series_id: '0042',
            name: 'Synthetic title',
            tmdb_id: 100,
            year: '2020',
        };
        transport.request = async (_source, _route, params) => {
            if (params.action === 'get_vod_info')
                return {
                    info: row,
                    movie_data: {
                        stream_id: '0042',
                        container_extension: 'mp4',
                    },
                };
            if (params.action === 'get_series_info')
                return {
                    info: row,
                    episodes: {
                        1: [
                            {
                                id: '71',
                                season: 1,
                                episode_num: 1,
                                container_extension: 'mp4',
                            },
                        ],
                    },
                };
            if (String(params.action).endsWith('_categories')) return [];
            return [row];
        };
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        try {
            const [local] = (
                await provider.catalog(
                    kind,
                    '',
                    0,
                    '',
                    new AbortController().signal
                )
            ).items;
            assert.equal(local.id, identity(source, kind, '0042'));
            assert.equal(
                (await mediaFavoriteReference(local, source))?.provider,
                'xtream'
            );
            assert.deepEqual(await mediaFavoriteReference(local, source), {
                provider: 'xtream',
                kind,
                id: '42',
            });
            assert.equal(local.providerId, '0042');
            const saved = resolveFavoriteMedia(
                source,
                { ...scope, content: { provider: 'xtream', kind, id: '42' } },
                { releaseYear: '2020' }
            )!;
            if (kind === 'series')
                assert.equal(
                    (
                        await provider.episodes(
                            saved,
                            new AbortController().signal
                        )
                    ).length,
                    1
                );
            else
                assert.match(
                    (
                        await provider.resolve(
                            saved,
                            new AbortController().signal
                        )
                    ).url,
                    /\/42\.(mp4|m3u8)$/
                );
        } finally {
            provider.dispose();
        }
    });

test('canonical Xtream favorites deduplicate padded local saves and retain their checkpoint key', () => {
    const local: Media = {
        id: identity(source, 'movie', '0042'),
        sourceId: source.id,
        providerId: '0042',
        kind: 'movie',
        title: 'Synthetic movie',
        raw: { tmdb_id: 100, year: '2020', sharedFavoriteIncarnation: 'first' },
    };
    const context = {
        sourceId: 'synthetic-library',
        sourceIncarnation: 'first',
        provider: 'xtream' as const,
    };
    const saved = resolveFavoriteMedia(
        source,
        { ...scope, content: { provider: 'xtream', kind: 'movie', id: '42' } },
        { tmdbId: '100', releaseYear: '2020' }
    )!;
    const data = recordProgress(
        {
            ...initialData(),
            sources: [source],
            favorites: [local],
            library: {
                url: 'https://library.example',
                instanceId: scope.instanceId,
                token: '',
                originals: {},
                lastSync: 0,
            },
            sharedFavoriteContexts: { 'synthetic-library': context },
        },
        { item: local, seconds: 75, duration: 300, updated: 1 }
    );
    assert.equal(scopeFavoriteSelection(saved, data).id, local.id);
    const queued = queueFavorite(
        {
            ...data,
            favoritesMode: 'shared',
            favoritesConsent: 'synthetic-consent',
        },
        source,
        saved,
        true,
        context,
        { provider: 'xtream', kind: 'movie', id: '42' },
        'synthetic-consent',
        'synthetic-device'
    ).data;
    assert.equal(sharedFavoriteMedia(queued).length, 1);
    assert.equal(data.positions[local.id].seconds, 75);
});
