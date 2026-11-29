import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    ProviderTransport,
    resolveFavoriteMedia,
    sameFavorite,
    scopeViewingItems,
} from '@iptvnator/tv/data-access';
import {
    findEpisode,
    initialData,
    nextEpisode,
    recordProgress,
    seriesAction,
    xtreamFavoriteHints,
    xtreamMediaFavoriteHints,
    type Source,
} from '@iptvnator/tv/util';

const source: Source = {
    id: 'synthetic',
    provider: 'xtream',
    name: 'Synthetic portal',
    url: 'https://portal.example',
};
const signal = () => new AbortController().signal;

test('current series details can confirm a saved release year after the catalog is checked', async () => {
    const parent = resolveFavoriteMedia(
        source,
        {
            instanceId: 'synthetic-instance',
            scope: 'shared',
            sourceId: 'synthetic-library',
            sourceIncarnation: 'first',
            content: { provider: 'xtream', kind: 'series', id: '42' },
        },
        { releaseYear: '2020' }
    );
    assert(parent);
    let catalog: { series_id: number; year?: string }[] = [{ series_id: 42 }];
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) =>
        params.action === 'get_series_info'
            ? {
                  info: { releasedate: '2020-01-01' },
                  episodes: { 1: [{ id: 71, episode_num: 1 }] },
              }
            : catalog;
    const provider = createProvider(source, transport, async () => undefined);
    try {
        assert.equal(
            (await provider.episodes(parent, signal()))[0]?.providerId,
            '71'
        );
        catalog = [{ series_id: 42, year: '2021' }];
        await assert.rejects(
            provider.episodes(parent, signal()),
            /unavailable/
        );
    } finally {
        provider.dispose();
    }
});

test('a current Xtream catalog can confirm playable details after the browse cache becomes stale', async () => {
    const item = resolveFavoriteMedia(
        source,
        {
            instanceId: 'synthetic-instance',
            scope: 'shared',
            sourceId: 'synthetic-library',
            sourceIncarnation: 'first',
            content: { provider: 'xtream', kind: 'movie', id: '42' },
        },
        { tmdbId: '100' }
    );
    assert(item);
    const url = 'https://media.example/current.mp4';
    let tmdbId = 200;
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => {
        if (params.action === 'get_vod_info')
            return { movie_data: { stream_id: 42, direct_source: url } };
        return params.action === 'get_vod_streams'
            ? [{ stream_id: 42, tmdb_id: tmdbId }]
            : [];
    };
    const provider = createProvider(source, transport, async () => undefined);
    try {
        await provider.catalog('movie', '', 0, '', signal());
        tmdbId = 100;
        assert.equal((await provider.resolve(item, signal())).url, url);
        tmdbId = 300;
        await assert.rejects(
            provider.resolve(item, signal()),
            /no longer matches/
        );
    } finally {
        provider.dispose();
    }
});

test('a replacement lazy Stalker episode starts without the removed episode’s checkpoint', async () => {
    const portal = {
        ...source,
        provider: 'stalker' as const,
        libraryId: 'synthetic-library',
        full: false,
    };
    const parent = resolveFavoriteMedia(portal, {
        instanceId: 'synthetic-instance',
        scope: 'shared',
        sourceId: portal.libraryId,
        sourceIncarnation: 'first',
        content: {
            provider: 'stalker',
            kind: 'series',
            mode: 'lazy',
            id: '42',
        },
    });
    assert(parent);
    let firstId = '71';
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => ({
        js: {
            data: params.season_id
                ? [firstId, '73'].map((id, index) => ({
                      id,
                      name: `Synthetic episode ${id}`,
                      series_number: index + 1,
                      is_episode: true,
                      cmd: `https://media.example/episode-${id}`,
                  }))
                : params.movie_id
                  ? [
                        {
                            id: '50',
                            name: 'Synthetic season',
                            is_season: true,
                            season_number: 1,
                            video_id: '42',
                        },
                    ]
                  : [{ id: '42', name: 'Synthetic series', is_series: true }],
        },
    });
    const initial = createProvider(portal, transport, async () => undefined);
    const abort = signal();
    const episodes = await initial
        .episodes(parent, abort)
        .finally(() => initial.dispose());
    const [saved, successor] = episodes;
    const data = recordProgress(
        { ...initialData(), sources: [portal] },
        { item: saved, seconds: 30, duration: 100, updated: 1 }
    );
    firstId = '72';
    const current = createProvider(portal, transport, async () => undefined);
    try {
        const supplied = await current.episodes(parent, abort);
        const [replacement] = scopeViewingItems(supplied, data);
        assert.equal(replacement.providerId, '72');
        assert.notEqual(replacement.id, saved.id);
        assert.equal(seriesAction(parent, supplied, data)?.kind, 'start');
        assert.equal(
            seriesAction(parent, [replacement], data)?.progress,
            undefined
        );
        assert.equal(findEpisode(saved, supplied, 'stalker'), undefined);
        assert.equal(nextEpisode(saved, supplied, 'stalker'), undefined);
        assert.equal(nextEpisode(saved, episodes, 'stalker'), successor);
        assert.equal(sameFavorite(saved, replacement, 'stalker'), false);
        assert.equal(data.positions[saved.id].seconds, 30);
        await assert.rejects(
            current.resolve(saved, abort),
            /no longer supplied/
        );
    } finally {
        current.dispose();
    }
});

for (const catalogYear of [undefined, '2021']) {
    test(`a year-only movie confirms fresh details after checking the catalog (${catalogYear})`, async () => {
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) =>
            params.action === 'get_vod_info'
                ? {
                      info: { releaseDate: '2020-01-01' },
                      movie_data: {
                          stream_id: 42,
                          direct_source: 'https://media.example/current',
                      },
                  }
                : [{ stream_id: 42, year: catalogYear }];
        const provider = createProvider(
            source,
            transport,
            async () => undefined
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
            { releaseYear: '2020' }
        );
        assert(item);
        try {
            if (catalogYear)
                await assert.rejects(
                    provider.resolve(item, signal()),
                    /no longer matches/i
                );
            else
                assert.equal(
                    (await provider.resolve(item, signal())).url,
                    'https://media.example/current'
                );
        } finally {
            provider.dispose();
        }
    });
}

test('year-only Xtream favorites reject contradictory playable matches in either order', async () => {
    const rows = [100, 200].map((tmdb_id) => ({
        stream_id: 42,
        year: '2020',
        tmdb_id,
        direct_source: `https://media.example/synthetic-${tmdb_id}`,
    }));
    for (const catalog of [rows, [...rows].reverse()]) {
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) => {
            if (params.action === 'get_vod_info')
                throw Error('Synthetic detail failure');
            return catalog;
        };
        const provider = createProvider(
            source,
            transport,
            async () => undefined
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
            { releaseYear: '2020' }
        );
        assert(item);
        await assert.rejects(
            provider.resolve(item, signal()),
            /no longer matches|ambiguous/i
        );
        const identified = {
            ...item,
            raw: {
                ...item.raw,
                sharedFavoriteHints: { releaseYear: '2020', tmdbId: '100' },
            },
        };
        assert.equal(
            (await provider.resolve(identified, signal())).url,
            rows[0].direct_source
        );
        const duplicateTransport = new ProviderTransport(
            'https://backend.example'
        );
        duplicateTransport.request = async (_source, _route, params) =>
            params.action === 'get_vod_info'
                ? Promise.reject(Error('Synthetic detail failure'))
                : [rows[0], { ...rows[0] }];
        assert.equal(
            (
                await createProvider(
                    source,
                    duplicateTransport,
                    async () => undefined
                ).resolve(item, signal())
            ).url,
            rows[0].direct_source
        );
    }
});

test('zero-year placeholders do not hide valid Xtream date aliases or become identity hints', () => {
    for (const year of ['0000', '0000-00-00', '0000/00/00', 0])
        assert.equal(
            xtreamFavoriteHints({ year, releasedate: '2020-05-01' })
                .releaseYear,
            '2020'
        );
    assert.equal(
        xtreamMediaFavoriteHints({
            id: 'synthetic',
            sourceId: source.id,
            providerId: '42',
            kind: 'movie',
            title: 'Synthetic movie',
            year: '0000-00-00',
            raw: {},
        }).releaseYear,
        undefined
    );
});

test('repeated Stalker wire pages retain a confirmed exact row without proving a legacy alias', async () => {
    for (const id of ['42', '84']) {
        const stalker: Source = { ...source, provider: 'stalker', full: false };
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async () => ({
            js: {
                data: [
                    {
                        id: '42',
                        stream_id: '84',
                        cmd: 'https://media.example/synthetic-stream',
                        use_http_tmp_link: 0,
                    },
                ],
                total_items: 2,
                max_page_items: 1,
            },
        });
        const item = resolveFavoriteMedia(stalker, {
            instanceId: 'synthetic-server',
            scope: 'shared',
            sourceId: 'synthetic-library',
            sourceIncarnation: 'first',
            content: { provider: 'stalker', kind: 'movie', id },
        });
        assert(item);
        const playback = createProvider(
            stalker,
            transport,
            async () => undefined
        ).resolve(item, signal());
        if (id === '42')
            assert.equal(
                (await playback).url,
                'https://media.example/synthetic-stream'
            );
        else
            await assert.rejects(
                playback,
                /unavailable|ambiguous|nothing_to_play/i
            );
    }
});
