import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    isFavoriteIn,
    ProviderTransport,
    resolveFavoriteMedia,
    scopeFavoriteSelection,
    scopeViewingItems,
} from '@iptvnator/tv/data-access';
import {
    initialData,
    findEpisode,
    recordProgress,
    recoverSeriesContext,
    withSeriesContext,
    xtreamMediaFavoriteHints,
    type Media,
    type Source,
} from '@iptvnator/tv/util';

const source: Source = {
    id: 'synthetic-source',
    libraryId: 'synthetic-library',
    name: 'Synthetic portal',
    provider: 'xtream',
    url: 'https://portal.example',
};
const signal = new AbortController().signal;
const movie = (tmdb: number | undefined, incarnation = 'current'): Media => ({
    id: 'synthetic-movie',
    sourceId: source.id,
    providerId: '42',
    kind: 'movie',
    title: 'Synthetic movie',
    raw: { tmdb, sharedFavoriteIncarnation: incarnation },
});
const save = (item: Media) => ({
    item,
    seconds: 40,
    duration: 100,
    updated: 1,
});

test('movie details recheck an initially borrowed viewing key before saving progress', async () => {
    const first = movie(100, 'retired');
    const second = {
        ...movie(200),
        id: 'synthetic-replacement-key',
        viewingBaseId: first.id,
    };
    const data = {
        ...initialData(),
        sources: [source],
        favoritesMode: 'shared' as const,
        sharedFavoriteContexts: {
            [source.libraryId!]: {
                sourceId: source.libraryId!,
                provider: 'xtream' as const,
                sourceIncarnation: 'current',
            },
        },
        positions: { [first.id]: save(first), [second.id]: save(second) },
    };
    const fresh = scopeFavoriteSelection(movie(undefined), data);
    assert.equal(fresh.id, second.id);
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async () => ({
        info: { name: 'Synthetic replacement movie', tmdb: 300 },
        movie_data: { stream_id: 42, container_extension: 'mp4' },
    });
    const provider = createProvider(source, transport, async () => undefined);
    try {
        const current = scopeFavoriteSelection(
            await provider.details(fresh, signal),
            data
        );
        assert.notEqual(current.id, first.id);
        assert.notEqual(current.id, second.id);
        const saved = recordProgress(data, { ...save(current), seconds: 60 });
        assert.equal(saved.positions[first.id].seconds, 40);
        assert.equal(saved.positions[second.id].seconds, 40);
        assert.equal(saved.positions[current.id].seconds, 60);
    } finally {
        provider.dispose();
    }
});

test('series identity supplied only in details survives episode snapshots and reload', async () => {
    const parent: Media = {
        ...movie(100),
        id: 'synthetic-series',
        kind: 'series',
    };
    const old = withSeriesContext(
        {
            ...movie(undefined),
            id: 'synthetic-episode',
            providerId: '71',
            parentId: parent.id,
            season: 1,
            episode: 1,
            kind: 'episode',
        },
        parent
    );
    const data = {
        ...initialData(),
        sources: [source],
        positions: { [old.id]: save(old) },
    };
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async () => ({
        info: { name: 'Synthetic replacement series', tmdb: 200 },
        episodes: {
            1: [{ id: 71, episode_num: 1, container_extension: 'mp4' }],
        },
    });
    const provider = createProvider(source, transport, async () => undefined);
    try {
        const detail = await provider.details({ ...parent, raw: {} }, signal);
        const [fresh] = await provider.episodes(detail, signal);
        const restored = JSON.parse(JSON.stringify(fresh)) as Media;
        assert.equal(
            xtreamMediaFavoriteHints(restored.parentSeries!).tmdbId,
            '200'
        );
        assert.equal(restored.parentSeries!.raw.details, undefined);
        const [scoped] = scopeViewingItems([restored], data);
        assert.notEqual(scoped.id, old.id);
        assert.equal(data.positions[scoped.id], undefined);
        const repaired = recoverSeriesContext(
            recordProgress(data, save(scoped)),
            [{ ...parent, raw: {} }]
        );
        assert.equal(
            xtreamMediaFavoriteHints(
                repaired.positions[scoped.id].item.parentSeries!
            ).tmdbId,
            '200'
        );
        assert.equal(scopeViewingItems([restored], repaired)[0].id, scoped.id);
    } finally {
        provider.dispose();
    }
});

test('a sparse catalog row cannot claim either of two distinct archived favorites', () => {
    const first = movie(100);
    const second = movie(200);
    assert.equal(
        isFavoriteIn([first, second], movie(undefined), [source]),
        false
    );
    assert.equal(isFavoriteIn([first, second], first, [source]), true);
    assert.equal(isFavoriteIn([first], movie(undefined), [source]), true);
    assert.equal(
        isFavoriteIn(
            [first],
            {
                ...first,
                raw: { tmdb: 100, sharedFavoriteIncarnation: null },
            },
            [source]
        ),
        true
    );
});

test('selecting a verified Stalker episode preserves playback during a catalog outage', async () => {
    const portal: Source = {
        ...source,
        provider: 'stalker',
        token: 'synthetic-token',
        full: false,
        macAddress: '00:00:00:00:00:01',
    };
    let unavailable = false;
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => {
        if (params.action === 'create_link')
            return { js: { cmd: 'https://media.example/synthetic-episode' } };
        if (unavailable) throw new Error('Synthetic catalog outage');
        return {
            js: {
                total_items: 1,
                data: [
                    {
                        id: '42',
                        series: [1],
                        cmd: '/ch/synthetic',
                        use_http_tmp_link: 1,
                    },
                ],
            },
        };
    };
    const parent = resolveFavoriteMedia(
        portal,
        {
            instanceId: 'synthetic-server',
            scope: 'shared',
            sourceId: portal.libraryId!,
            sourceIncarnation: 'current',
            content: {
                provider: 'stalker',
                kind: 'series',
                id: '42',
                mode: 'embedded',
            },
        },
        { title: 'Synthetic series', episodes: [1] }
    );
    assert(parent);
    const provider = createProvider(portal, transport, async () => undefined);
    try {
        const [episode] = await provider.episodes(parent, signal);
        unavailable = true;
        const selected = scopeFavoriteSelection(episode, {
            ...initialData(),
            sources: [portal],
            favoritesMode: 'shared',
            sharedFavoriteContexts: {
                [portal.libraryId!]: {
                    sourceId: portal.libraryId!,
                    provider: 'stalker',
                    sourceIncarnation: 'current',
                },
            },
        });
        assert.equal(selected.raw, episode.raw);
        assert.equal(
            (await provider.resolve(selected, signal)).url,
            'https://media.example/synthetic-episode'
        );
    } finally {
        provider.dispose();
    }
});

for (const number of [undefined, NaN])
    test(`a restarted Xtream episode with unknown numbering resumes by its unique stream (${number})`, async () => {
        const parent = resolveFavoriteMedia(
            source,
            {
                instanceId: 'synthetic-server',
                scope: 'shared',
                sourceId: source.libraryId!,
                sourceIncarnation: 'current',
                content: { provider: 'xtream', kind: 'series', id: '42' },
            },
            { title: 'Synthetic series', tmdbId: '100' }
        );
        assert(parent);
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async () => ({
            info: { tmdb: 100 },
            episodes: {
                1: [
                    { id: 71, episode_num: number, container_extension: 'mp4' },
                ],
            },
        });
        const first = createProvider(source, transport, async () => undefined);
        const [episode] = await first.episodes(parent, signal);
        first.dispose();
        const restored = JSON.parse(
            JSON.stringify({ ...episode, episode: number })
        ) as Media;
        const restarted = createProvider(
            source,
            transport,
            async () => undefined
        );
        try {
            assert.match(
                (await restarted.resolve(restored, signal)).url,
                /\/71\.mp4$/
            );
        } finally {
            restarted.dispose();
        }
    });

test('unknown episode coordinates cannot choose a different or duplicate stream', () => {
    const parent: Media = { ...movie(100), kind: 'series' };
    const saved = withSeriesContext(
        {
            ...movie(undefined),
            kind: 'episode',
            id: 'synthetic-episode',
            providerId: '71',
            parentId: parent.id,
            season: 1,
            episode: NaN,
        },
        parent
    );
    const fresh = { ...saved, episode: undefined };
    assert.equal(findEpisode(saved, [fresh]), fresh);
    assert.equal(findEpisode(saved, [fresh, { ...fresh }]), undefined);
    assert.equal(
        findEpisode(saved, [{ ...fresh, id: 'other', providerId: '72' }]),
        undefined
    );
    assert.equal(
        findEpisode({ ...saved, episode: 1 }, [{ ...fresh, episode: 2 }]),
        undefined
    );
});
