import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    ProviderRequestError,
    ProviderTransport,
    resolveFavoriteMedia,
    scopeViewingItems,
    scopeFavoriteSelection,
    hasRetiredViewingSource,
} from '@iptvnator/tv/data-access';
import {
    initialData,
    withSeriesContext,
    recordProgress,
    seriesListKey,
    seriesForEpisode,
    continueWatching,
    type Source,
    type Media,
} from '@iptvnator/tv/util';

const source: Source = {
    id: 'synthetic-source',
    provider: 'xtream',
    name: 'Synthetic portal',
    url: 'https://portal.example',
};

test('viewing source checks retain known checkpoint provenance without rejecting unverified first playback or disconnected archives', () => {
    const linked: Source = {
        ...source,
        provider: 'stalker',
        libraryId: 'synthetic-library',
    };
    const old: Media = {
        id: 'synthetic-history-key',
        sourceId: linked.id,
        providerId: '42',
        kind: 'live',
        title: 'Synthetic channel',
        raw: { id: '42', origin: 'itv', sharedFavoriteIncarnation: 'retired' },
    };
    const data = recordProgress(
        {
            ...initialData(),
            sources: [linked],
            library: {
                url: 'https://library.example',
                instanceId: 'synthetic-instance',
                token: '',
                lastSync: 0,
                originals: {},
            },
            sharedFavoriteContexts: {
                'synthetic-library': {
                    sourceId: 'synthetic-library',
                    sourceIncarnation: 'current',
                    provider: 'stalker',
                },
            },
        },
        { item: old, seconds: 25, duration: 100, updated: 1 }
    );
    assert(hasRetiredViewingSource(old, data));
    const unknown = {
        ...old,
        raw: { ...old.raw, sharedFavoriteIncarnation: null },
    };
    assert(hasRetiredViewingSource(unknown, data));
    assert(
        hasRetiredViewingSource(old, { ...data, sharedFavoriteContexts: {} })
    );
    assert.equal(
        hasRetiredViewingSource(
            { ...unknown, id: 'synthetic-unowned-key' },
            data
        ),
        false
    );
    assert.equal(
        hasRetiredViewingSource(old, { ...data, library: undefined }),
        false
    );
    const current = scopeFavoriteSelection(
        { ...old, raw: { ...old.raw, sharedFavoriteIncarnation: 'current' } },
        data
    );
    assert.notEqual(current.id, old.id);
    assert.equal(hasRetiredViewingSource(current, data), false);
    const parent = { ...old, kind: 'series' as const };
    const episode = withSeriesContext(
        {
            ...old,
            id: 'synthetic-episode',
            kind: 'episode',
            parentId: parent.id,
            season: 1,
            episode: 1,
            raw: {},
        },
        parent
    );
    assert(hasRetiredViewingSource(episode, data));
});

for (const mode of ['embedded', 'lazy', 'regular'] as const)
    test(`typed Stalker parent aliases share one compatible list (${mode})`, () => {
        const parent: Media = {
            id: 'synthetic-first-parent',
            sourceId: source.id,
            providerId: '42',
            kind: 'series',
            title: 'Synthetic series',
            raw: {
                id: '42',
                origin: mode === 'regular' ? 'series' : 'vod',
                is_series: true,
                sharedReference: {
                    provider: 'stalker',
                    kind: 'series',
                    mode,
                    id: '42',
                },
                sharedFavoriteIncarnation: 'current',
            },
        };
        const episode = (id: string, number: number) =>
            withSeriesContext(
                {
                    id: `synthetic-${mode}-${number}`,
                    sourceId: source.id,
                    providerId: String(70 + number),
                    kind: 'episode',
                    title: 'Synthetic episode',
                    parentId: id,
                    season: 1,
                    episode: number,
                    raw: {},
                },
                { ...parent, id }
            );
        const first = episode(parent.id, 1),
            second = episode('synthetic-second-parent', 2);
        let data = recordProgress(
            { ...initialData(), sources: [{ ...source, provider: 'stalker' }] },
            { item: first, seconds: 30, duration: 100, updated: 1 }
        );
        data = recordProgress(data, {
            item: second,
            seconds: 30,
            duration: 100,
            updated: 2,
        });
        assert.equal(
            seriesListKey(first, seriesForEpisode(first), data),
            seriesListKey(second, seriesForEpisode(second), data)
        );
        assert.equal(seriesListKey(first), seriesListKey(second));
        assert.deepEqual(
            continueWatching(data).map((entry) => entry.item.id),
            [second.id]
        );
    });
for (const provider of ['stalker', 'm3u', 'xtream'] as const)
    test(`replacement live playback keeps the retired checkpoint untouched (${provider})`, () => {
        const original: Media = {
            id: 'synthetic-live-key',
            sourceId: source.id,
            providerId: provider === 'm3u' ? 'https://media.example/42' : '42',
            kind: 'live',
            title: 'Synthetic channel',
            raw: {
                id: '42',
                url: 'https://media.example/42',
                sharedFavoriteIncarnation: 'retired',
            },
        };
        let data = recordProgress(
            { ...initialData(), sources: [{ ...source, provider }] },
            { item: original, seconds: 25, duration: 100, updated: 1 }
        );
        const current = {
            ...original,
            raw: { ...original.raw, sharedFavoriteIncarnation: 'current' },
        };
        const unknown = {
            ...original,
            raw: { ...original.raw, sharedFavoriteIncarnation: null },
        };
        const partial = recordProgress(data, {
            item: scopeViewingItems([unknown], data)[0],
            seconds: 30,
            duration: 100,
            updated: 2,
        });
        assert.equal(
            partial.positions[original.id].item.raw.sharedFavoriteIncarnation,
            'retired'
        );
        const [scoped] = scopeViewingItems([current], data);
        assert.notEqual(scoped.id, original.id);
        data = recordProgress(data, {
            item: scoped,
            seconds: 50,
            duration: 100,
            updated: 2,
        });
        assert.equal(data.positions[original.id].seconds, 25);
        assert.equal(data.positions[scoped.id].seconds, 50);
        assert.equal(scopeViewingItems([current], data)[0].id, scoped.id);
        const [unresolved] = scopeViewingItems([unknown], data);
        assert.notEqual(unresolved.id, original.id);
        assert.notEqual(unresolved.id, scoped.id);
    });
test('compatible series checkpoints share a list after the old favorite releases the catalog parent key', () => {
    const original: Media = {
        id: 'synthetic-series',
        sourceId: source.id,
        providerId: '42',
        kind: 'series',
        title: 'Synthetic original series',
        raw: { tmdb_id: 100 },
    };
    let data = { ...initialData(), sources: [source], favorites: [original] };
    const replacement = {
        ...original,
        title: 'Synthetic replacement series',
        raw: { tmdb_id: 200 },
    };
    const [scoped] = scopeViewingItems([replacement], data);
    assert.notEqual(scoped.id, original.id);
    const episode = (parent: Media, number: number) =>
        withSeriesContext(
            {
                id: `synthetic-episode-${number}`,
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
    const first = episode(scoped, 1);
    data = recordProgress(data, {
        item: first,
        seconds: 30,
        duration: 100,
        updated: 1,
    });
    data = { ...data, favorites: [] };
    const [current] = scopeViewingItems([replacement], data);
    assert.equal(current.id, original.id);
    const second = episode(current, 2);
    data = recordProgress(data, {
        item: second,
        seconds: 30,
        duration: 100,
        updated: 2,
    });
    assert.equal(
        seriesListKey(first, seriesForEpisode(first), data),
        seriesListKey(second, seriesForEpisode(second), data)
    );
    assert.deepEqual(
        continueWatching(data).map((entry) => entry.item.id),
        [second.id]
    );
    const old = episode(original, 3);
    data = recordProgress(data, {
        item: old,
        seconds: 30,
        duration: 100,
        updated: 3,
    });
    assert.notEqual(
        seriesListKey(old, seriesForEpisode(old), data),
        seriesListKey(second, seriesForEpisode(second), data)
    );
    assert.equal(continueWatching(data).length, 2);
});

test('a favoriteContentType radio marker keeps hydrated radio and TV checkpoints distinct', async () => {
    const stalker: Source = { ...source, provider: 'stalker', full: false };
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => {
        const row = {
            id: '42',
            name: 'Synthetic channel',
            cmd: `https://media.example/${params.type}`,
            use_http_tmp_link: 0,
            ...(params.type === 'radio'
                ? { favoriteContentType: 'radio' }
                : {}),
        };
        return params.action === 'get_all_channels'
            ? { js: [row] }
            : { js: { total_items: 1, data: [row] } };
    };
    const provider = createProvider(stalker, transport, async () => undefined);
    let data = { ...initialData(), sources: [stalker] };
    const keys: string[] = [];
    try {
        for (const kind of ['live', 'radio'] as const) {
            const item = resolveFavoriteMedia(stalker, {
                instanceId: 'synthetic-instance',
                scope: 'shared',
                sourceId: 'synthetic-library',
                sourceIncarnation: 'current',
                content: { provider: 'stalker', kind, id: '42' },
            });
            assert(item);
            const resolved = await provider.resolve(
                item,
                new AbortController().signal
            );
            assert(resolved.item);
            keys.push(resolved.item.id);
            data = recordProgress(data, {
                item: resolved.item,
                seconds: 0,
                duration: 0,
                updated: keys.length,
            });
        }
        assert.notEqual(keys[0], keys[1]);
        assert.equal(data.history.length, 2);
    } finally {
        provider.dispose();
    }
});

for (const temporaryLinkFlag of [1, undefined])
    test(`Stalker tunes ITV-sourced stations with temporary-link flag ${temporaryLinkFlag}`, async () => {
        const stalker: Source = { ...source, provider: 'stalker', full: false };
        const transport = new ProviderTransport('https://backend.example');
        const linkTypes: unknown[] = [];
        transport.request = async (_source, _route, params) => {
            if (params.action === 'create_link') {
                linkTypes.push(params.type);
                return { js: { cmd: 'https://media.example/radio' } };
            }
            if (params.action === 'get_genres') return { js: [] };
            const row = {
                id: '42',
                name: 'Synthetic station',
                radio: 'true',
                cmd: 'ffmpeg https://media.example/radio',
                use_http_tmp_link:
                    params.type === 'radio' ? 1 : temporaryLinkFlag,
            };
            return params.action === 'get_all_channels'
                ? { js: [row] }
                : { js: { total_items: 1, data: [row] } };
        };
        const provider = createProvider(
            stalker,
            transport,
            async () => undefined
        );
        const signal = new AbortController().signal;
        try {
            const {
                items: [catalog],
            } = await provider.catalog('live', '', 0, '', signal);
            assert(catalog);
            await provider.resolve(catalog, signal);
            const favorite = resolveFavoriteMedia(stalker, {
                instanceId: 'synthetic-instance',
                scope: 'shared',
                sourceId: 'synthetic-library',
                sourceIncarnation: 'current',
                content: { provider: 'stalker', kind: 'radio', id: '42' },
            });
            assert(favorite);
            await provider.resolve(favorite, signal);
            assert.deepEqual(linkTypes, ['itv', 'radio']);
        } finally {
            provider.dispose();
        }
    });

for (const [radio, response] of [
    [true, 'empty'],
    [false, 'empty'],
    ['stream type', 'empty'],
    ['radio command', 'empty'],
    [true, 'method error'],
    [false, 'method error'],
    [true, 'upstream 501'],
    [false, 'upstream 501'],
] as const) {
    test(`shared Stalker radio checks ITV for radio evidence (${radio}, radio response: ${response})`, async () => {
        const stalker: Source = { ...source, provider: 'stalker', full: false };
        const transport = new ProviderTransport('https://backend.example');
        const linkTypes: unknown[] = [];
        transport.request = async (_source, _route, { type, action }) => {
            if (action === 'create_link') {
                linkTypes.push(type);
                return { js: { cmd: 'https://media.example/confirmed-radio' } };
            }
            if (type === 'radio') {
                if (response === 'method error')
                    return { js: { error: 'Method not supported' } };
                if (response === 'upstream 501')
                    throw new ProviderRequestError(501, true);
            }
            const rows =
                type === 'itv'
                    ? [
                          {
                              id: '42',
                              category_id: 'itv',
                              cmd: 'ffmpeg https://media.example/unconfirmed-radio',
                              ...(radio === 'stream type'
                                  ? { stream_type: 'radio' }
                                  : radio === 'radio command'
                                    ? {
                                          stream_type: 'live',
                                          cmd: 'ffrt4://radio/42/index.mp3',
                                      }
                                    : { radio }),
                          },
                      ]
                    : [];
            return action === 'get_all_channels'
                ? { js: rows }
                : { js: { data: rows, total_items: rows.length } };
        };
        const provider = createProvider(
            stalker,
            transport,
            async () => undefined
        );
        const favorite = resolveFavoriteMedia(stalker, {
            instanceId: 'synthetic-instance',
            scope: 'shared',
            sourceId: 'synthetic-library',
            sourceIncarnation: 'current',
            content: { provider: 'stalker', kind: 'radio', id: '42' },
        });
        assert(favorite);
        try {
            const playback = provider.resolve(
                favorite,
                new AbortController().signal
            );
            if (radio) {
                const selected = await playback;
                assert.equal(
                    selected.url,
                    'https://media.example/confirmed-radio'
                );
                assert.equal(selected.item?.raw.origin, 'itv');
                assert.equal(selected.item?.raw.favoriteContentType, 'radio');
                assert.deepEqual(linkTypes, ['itv']);
            } else {
                await assert.rejects(playback, /unavailable/);
                assert.deepEqual(linkTypes, []);
            }
        } finally {
            provider.dispose();
        }
    });
}

test('a positive radio type hint cannot override an explicit television flag', async () => {
    const stalker: Source = { ...source, provider: 'stalker', full: false };
    const transport = new ProviderTransport('https://backend.example');
    const row = {
        id: '42',
        name: 'Synthetic channel',
        cmd: 'https://media.example/television',
        use_http_tmp_link: 0,
        radio: false,
        favoriteContentType: 'radio',
    };
    transport.request = async (_source, _route, params) =>
        params.action === 'get_all_channels'
            ? { js: [row] }
            : { js: { total_items: 1, data: [row] } };
    const item = resolveFavoriteMedia(stalker, {
        instanceId: 'synthetic-instance',
        scope: 'shared',
        sourceId: 'synthetic-library',
        sourceIncarnation: 'current',
        content: { provider: 'stalker', kind: 'radio', id: '42' },
    });
    assert(item);
    const provider = createProvider(stalker, transport, async () => undefined);
    try {
        await assert.rejects(
            provider.resolve(item, new AbortController().signal),
            /unavailable/i
        );
    } finally {
        provider.dispose();
    }
});
