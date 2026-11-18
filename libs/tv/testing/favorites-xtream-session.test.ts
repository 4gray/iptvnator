import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    ProviderTransport,
    resolveFavoriteMedia,
} from '@iptvnator/tv/data-access';
import type { Source } from '@iptvnator/tv/util';
import type { FavoriteAddress } from '@iptvnator/shared/interfaces/favorites-sync';

const source: Source = {
    id: 'synthetic-source',
    name: 'Synthetic portal',
    provider: 'xtream',
    url: 'https://portal.example',
    username: 'synthetic-user',
    password: 'synthetic-password',
};
const address: FavoriteAddress = {
    instanceId: 'synthetic-server',
    scope: 'shared',
    sourceId: 'synthetic-shared-source',
    sourceIncarnation: 'generation',
    content: { provider: 'xtream', kind: 'series', id: '42' },
};
const signal = new AbortController().signal;

for (const mode of [
    'reused-parent',
    'removed-episode',
    'ambiguous',
    'changed-episode-id',
    'exact-duplicate',
    'unconfirmed-parent',
])
    test(`a resumed shared Xtream episode validates its parent and current coordinates (${mode})`, async () => {
        let restarted = false;
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) =>
            params.action === 'get_series'
                ? [{ series_id: 42 }]
                : {
                      info: {
                          tmdb:
                              restarted && mode === 'unconfirmed-parent'
                                  ? undefined
                                  : restarted && mode === 'reused-parent'
                                    ? 200
                                    : 100,
                          name: 'Synthetic series',
                      },
                      episodes: {
                          '1':
                              restarted && mode === 'removed-episode'
                                  ? []
                                  : Array.from(
                                        {
                                            length:
                                                restarted &&
                                                [
                                                    'ambiguous',
                                                    'exact-duplicate',
                                                ].includes(mode)
                                                    ? 2
                                                    : 1,
                                        },
                                        (_, index) => ({
                                            id: restarted
                                                ? (mode === 'exact-duplicate'
                                                      ? 71
                                                      : 72) + index
                                                : 71,
                                            episode_num: 1,
                                            season: 1,
                                            container_extension: restarted
                                                ? 'mkv'
                                                : 'mp4',
                                            title: 'Synthetic episode',
                                        })
                                    ),
                      },
                  };
        const parent = resolveFavoriteMedia(source, address, { tmdbId: '100' });
        assert(parent);
        const first = createProvider(source, transport, async () => undefined);
        const [episode] = await first.episodes(parent, signal);
        assert(episode);
        const saved = structuredClone(episode);
        first.dispose();
        restarted = true;
        const second = createProvider(source, transport, async () => undefined);
        if (mode === 'changed-episode-id' || mode === 'exact-duplicate')
            assert.match(
                (await second.resolve(saved, signal)).url,
                mode === 'exact-duplicate' ? /\/71\.mkv$/ : /\/72\.mkv$/
            );
        else
            await assert.rejects(
                second.resolve(saved, signal),
                /unavailable|no longer supplied/
            );
        assert.equal(saved.providerId, '71');
        second.dispose();
    });

for (const confirmed of [false, true])
    test(`a catalog-verified Xtream movie keeps its fresh details through an outage (confirmed ${confirmed})`, async () => {
        let offline = false;
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) => {
            if (offline) throw new Error('Synthetic provider outage');
            return params.action === 'get_vod_info'
                ? {
                      movie_data: {
                          stream_id: 42,
                          direct_source: 'https://media.example/current',
                      },
                  }
                : [{ stream_id: 42, ...(confirmed ? { tmdb_id: 100 } : {}) }];
        };
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        const item = resolveFavoriteMedia(
            source,
            {
                ...address,
                content: { provider: 'xtream', kind: 'movie', id: '42' },
            },
            { tmdbId: '100' }
        );
        assert(item);
        const loaded = await provider.details(item, signal);
        offline = true;
        if (confirmed)
            assert.equal(
                (await provider.resolve(loaded, signal)).url,
                'https://media.example/current'
            );
        else await assert.rejects(provider.resolve(loaded, signal), /outage/);
        provider.dispose();
    });
