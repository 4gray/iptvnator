import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    ProviderTransport,
    resolveFavoriteMedia,
    scopeViewingItems,
} from '@iptvnator/tv/data-access';
import {
    initialData,
    recordProgress,
    setWatchState,
    findEpisode,
    withSeriesContext,
    type Media,
    type Source,
} from '@iptvnator/tv/util';

const source: Source = {
    id: 'synthetic-source',
    name: 'Synthetic portal',
    provider: 'xtream',
    url: 'https://portal.example',
    username: 'synthetic-user',
    password: 'synthetic-password',
};
const signal = () => new AbortController().signal;
function saved(kind: 'movie' | 'series' | 'radio', hints = {}) {
    const item = resolveFavoriteMedia(
        { ...source, provider: kind === 'radio' ? 'stalker' : 'xtream' },
        {
            instanceId: 'synthetic-instance',
            scope: 'shared',
            sourceId: 'synthetic-library',
            sourceIncarnation: 'first',
            content:
                kind === 'radio'
                    ? { provider: 'stalker', kind, id: '42' }
                    : { provider: 'xtream', kind, id: '42' },
        },
        hints
    );
    assert(item);
    return item;
}

test('an ordinary remapped Xtream episode retains its proven viewing alias for sequence lookup', () => {
    const parent: Media = {
        id: 'synthetic-series',
        sourceId: source.id,
        providerId: '42',
        kind: 'series',
        title: 'Synthetic series',
        raw: { tmdb_id: 100 },
    };
    const episode = withSeriesContext(
        {
            id: 'synthetic-episode-71',
            sourceId: source.id,
            providerId: '71',
            kind: 'episode',
            title: 'Synthetic episode',
            parentId: parent.id,
            season: 1,
            episode: 1,
            raw: {},
        },
        parent
    );
    const data = recordProgress(
        { ...initialData(), sources: [source] },
        { item: episode, seconds: 90, duration: 100, updated: 1 }
    );
    const [moved] = scopeViewingItems(
        [{ ...episode, id: 'synthetic-episode-72', providerId: '72' }],
        data
    );
    assert.equal(moved.id, episode.id);
    assert.equal(findEpisode(episode, [moved]), moved);
    assert.equal(
        findEpisode(episode, [{ ...moved, ambiguousEpisodeCoordinates: true }]),
        undefined
    );
});

test('shared movie details without catalog identity cannot become an offline playback cache', async () => {
    const transport = new ProviderTransport('https://backend.example');
    let offline = false;
    transport.request = async (_source, _route, params) => {
        if (offline) throw new Error('Synthetic outage');
        if (params.action === 'get_vod_info')
            return {
                movie_data: { stream_id: 42, container_extension: 'mp4' },
            };
        return [{ stream_id: 42 }];
    };
    const provider = createProvider(source, transport, async () => undefined);
    const detail = await provider.details(saved('movie'), signal());
    offline = true;
    await assert.rejects(
        provider.resolve(detail, signal()),
        /outage|unavailable/i
    );
});

test('fresh conflicting series details revoke previously verified episode payloads', async () => {
    const transport = new ProviderTransport('https://backend.example');
    let tmdb = 100;
    transport.request = async () => ({
        info: { tmdb_id: tmdb },
        episodes: {
            1: [
                {
                    id: 71,
                    episode_num: 1,
                    season: 1,
                    container_extension: 'mp4',
                },
            ],
        },
    });
    const provider = createProvider(source, transport, async () => undefined);
    const first = await provider.details(
        saved('series', { tmdbId: '100' }),
        signal()
    );
    const [episode] = await provider.episodes(first, signal());
    assert(episode);
    tmdb = 200;
    const reopened = await provider.details(first, signal());
    await assert.rejects(
        provider.episodes(reopened, signal()),
        /matches|identity|unavailable/i
    );
    await assert.rejects(
        provider.episodes(first, signal()),
        /matches|identity|unavailable/i
    );
    await assert.rejects(
        provider.resolve(episode, signal()),
        /matches|identity|unavailable/i
    );
});

test('fresh series verification invalidates prior episode objects even when opened through a different selection', async () => {
    const transport = new ProviderTransport('https://backend.example');
    let tmdb = 100;
    transport.request = async () => ({
        info: { tmdb_id: tmdb },
        episodes: {
            1: [
                {
                    id: 71,
                    episode_num: 1,
                    season: 1,
                    container_extension: 'mp4',
                },
            ],
        },
    });
    const provider = createProvider(source, transport, async () => undefined);
    const item = saved('series', { tmdbId: '100' });
    const first = await provider.details(item, signal());
    const [episode] = await provider.episodes(first, signal());
    tmdb = 200;
    await provider.details(item, signal());
    await assert.rejects(
        provider.resolve(episode, signal()),
        /matches|identity|unavailable/i
    );
});

test('refreshing a different series preserves verified episode playback during a temporary outage', async () => {
    const transport = new ProviderTransport('https://backend.example');
    let offline = false;
    transport.request = async (_source, _route, params) => {
        if (offline) throw new Error('Synthetic outage');
        return {
            info: { tmdb_id: 100 },
            episodes: {
                1: [
                    {
                        id: Number(params.series_id) + 29,
                        episode_num: 1,
                        season: 1,
                        container_extension: 'mp4',
                    },
                ],
            },
        };
    };
    const provider = createProvider(source, transport, async () => undefined);
    const first = await provider.details(
        saved('series', { tmdbId: '100' }),
        signal()
    );
    const [episode] = await provider.episodes(first, signal());
    const other = saved('series', { tmdbId: '100' });
    await provider.details(
        { ...other, id: 'synthetic-other-series', providerId: '43' },
        signal()
    );
    offline = true;
    assert.match((await provider.resolve(episode, signal())).url, /\/71\.mp4$/);
});

test('radio endpoints can infer omitted or blank optional type hints', async () => {
    for (const marker of [
        {},
        { radio: '' },
        { stream_type: ' ' },
        { favoriteContentType: '' },
        { radio: 'true', stream_type: 'live' },
    ]) {
        const transport = new ProviderTransport('https://backend.example');
        const row = {
            id: '42',
            cmd: 'https://media.example/radio',
            use_http_tmp_link: 0,
            ...marker,
        };
        transport.request = async (_source, _route, params) =>
            params.action === 'get_all_channels'
                ? { js: [row] }
                : { js: { total_items: 1, data: [row] } };
        const provider = createProvider(
            { ...source, provider: 'stalker', full: false },
            transport,
            async () => undefined
        );
        try {
            assert.equal(
                (await provider.resolve(saved('radio'), signal())).url,
                row.cmd
            );
        } finally {
            provider.dispose();
        }
    }
});

test('shared series without optional identity hints can open a current same-ID episode response', async () => {
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) =>
        params.action === 'get_series_info'
            ? {
                  episodes: {
                      1: [
                          {
                              id: 71,
                              episode_num: 1,
                              season: 1,
                              container_extension: 'mp4',
                          },
                      ],
                  },
              }
            : [{ series_id: 42 }];
    const provider = createProvider(source, transport, async () => undefined);
    assert.equal(
        (await provider.episodes(saved('series'), signal())).length,
        1
    );
});

for (const marker of [
    { radio: 'false' },
    { radio: 0 },
    { stream_type: 'live' },
])
    test(`a Stalker radio lookup cannot relabel explicit television rows (${JSON.stringify(marker)})`, async () => {
        const transport = new ProviderTransport('https://backend.example');
        const row = {
            id: '42',
            cmd: 'https://media.example/television',
            use_http_tmp_link: 0,
            ...marker,
        };
        transport.request = async (_source, _route, params) =>
            params.action === 'get_all_channels'
                ? { js: [row] }
                : { js: { total_items: 1, data: [row] } };
        const provider = createProvider(
            { ...source, provider: 'stalker', full: false },
            transport,
            async () => undefined
        );
        try {
            await assert.rejects(
                provider.resolve(saved('radio'), signal()),
                /unavailable/i
            );
        } finally {
            provider.dispose();
        }
    });

for (const placeholder of [0, ''])
    test(`Xtream ignores a placeholder nested ID when a complete top-level source matches (${JSON.stringify(placeholder)})`, async () => {
        for (const nested of [placeholder, 43]) {
            const transport = new ProviderTransport('https://backend.example');
            transport.request = async () => ({
                movie_data: { stream_id: nested },
                stream_id: 42,
                container_extension: 'mp4',
            });
            const item: Media = {
                id: 'synthetic-movie',
                sourceId: source.id,
                providerId: '42',
                kind: 'movie',
                title: 'Synthetic movie',
                raw: {},
            };
            const result = createProvider(
                source,
                transport,
                async () => undefined
            ).resolve(item, signal());
            if (nested === 43)
                await assert.rejects(result, /identity|no complete/i);
            else assert.match((await result).url, /\/42\.mp4$/);
        }
    });

test('an older Xtream response cannot restore proof revoked by a newer conflicting series reply', async () => {
    const transport = new ProviderTransport('https://backend.example');
    const payload = (id: number) => ({
        info: { tmdb_id: id },
        episodes: {
            1: [
                {
                    id: 71,
                    episode_num: 1,
                    season: 1,
                    container_extension: 'mp4',
                },
            ],
        },
    });
    let release!: (value: ReturnType<typeof payload>) => void;
    const late = new Promise<ReturnType<typeof payload>>((resolve) => {
        release = resolve;
    });
    let calls = 0;
    transport.request = async () => (++calls === 1 ? late : payload(200));
    const provider = createProvider(source, transport, async () => undefined);
    const selection = saved('series', { tmdbId: '100' });
    const older = provider.details(selection, signal());
    await provider.details({ ...selection, providerId: '0042' }, signal());
    release(payload(100));
    const detail = await older;
    await assert.rejects(provider.episodes(detail, signal()), /unavailable/i);
});

test('an open episode selection drops a borrowed key once its exact stream gains a checkpoint', () => {
    const parent = saved('series', { tmdbId: '100' });
    const episode = (providerId: string) =>
        withSeriesContext(
            {
                id: `synthetic-episode-${providerId}`,
                sourceId: source.id,
                providerId,
                kind: 'episode',
                parentId: parent.id,
                title: 'Synthetic episode',
                season: 1,
                episode: 1,
                raw: {},
            },
            parent
        );
    const old = episode('71');
    const current = episode('72');
    const before = recordProgress(
        { ...initialData(), sources: [source] },
        {
            item: old,
            seconds: 40,
            duration: 100,
            updated: 1,
        }
    );
    const [open] = scopeViewingItems([current], before);
    assert.equal(open.id, old.id);
    const latest = recordProgress(before, {
        item: current,
        seconds: 10,
        duration: 100,
        updated: 2,
    });
    const [reselected] = scopeViewingItems([open], latest);
    assert.equal(reselected.id, current.id);
    assert.equal(latest.positions[reselected.id].seconds, 10);
    assert.deepEqual(
        setWatchState(latest, reselected, 'watched').positions[old.id],
        before.positions[old.id]
    );
});
