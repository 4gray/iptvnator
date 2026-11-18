import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    ProviderTransport,
    resolveFavoriteMedia,
} from '@iptvnator/tv/data-access';
import type { Source } from '@iptvnator/tv/util';

const source: Source = {
    id: 'synthetic-source',
    provider: 'xtream',
    name: 'Synthetic portal',
    url: 'https://portal.example',
    username: 'synthetic-user',
    password: 'synthetic-password',
};
const address = {
    instanceId: 'synthetic-server',
    scope: 'shared' as const,
    sourceId: 'synthetic-library',
    sourceIncarnation: 'first',
};

test('legacy Stalker aliases require coverage without a skipped malformed page', async () => {
    for (const gap of [false, true]) {
        const transport = new ProviderTransport('https://backend.example');
        const row = {
            id: '100',
            stream_id: '42',
            cmd: 'https://media.example/alias',
            use_http_tmp_link: 0,
        };
        transport.request = async (_source, _route, params) => {
            if (params.action === 'get_all_channels') return { js: [] };
            if (params.genre !== '*') return { js: { data: [] } };
            return {
                js: {
                    data:
                        params.p === 1
                            ? [row]
                            : params.p === 2 && gap
                              ? [null]
                              : [],
                },
            };
        };
        const stalker: Source = { ...source, provider: 'stalker', full: false };
        const item = resolveFavoriteMedia(stalker, {
            ...address,
            content: { provider: 'stalker', kind: 'live', id: '42' },
        });
        assert(item);
        const provider = createProvider(
            stalker,
            transport,
            async () => undefined
        );
        try {
            const response = provider.resolve(
                item,
                new AbortController().signal
            );
            if (gap) await assert.rejects(response, /unavailable/i);
            else assert.equal((await response).url, row.cmd);
        } finally {
            provider.dispose();
        }
    }
});

test('Xtream playback prefers catalog confirmation of fresh details over sparse rows in either order', async () => {
    for (const ids of [
        [undefined, 100],
        [100, undefined],
    ]) {
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) =>
            params.action === 'get_vod_info'
                ? {
                      info: { tmdb_id: 100, year: '2020' },
                      movie_data: { stream_id: 42 },
                  }
                : ids.map((tmdb_id) => ({
                      stream_id: 42,
                      tmdb_id,
                      year: '2020',
                      direct_source: `https://media.example/${tmdb_id ?? 'unknown'}.mp4`,
                  }));
        const item = resolveFavoriteMedia(
            source,
            {
                ...address,
                content: { provider: 'xtream', kind: 'movie', id: '42' },
            },
            { releaseYear: '2020' }
        );
        assert(item);
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        try {
            assert.equal(
                (await provider.resolve(item, new AbortController().signal))
                    .url,
                'https://media.example/100.mp4'
            );
        } finally {
            provider.dispose();
        }
    }
});

for (const later of ['empty', 'same', 'conflicting'] as const)
    test(`malformed Stalker pages retain collision evidence without supplying playback (${later})`, async () => {
        const stalker: Source = { ...source, provider: 'stalker', full: false };
        const transport = new ProviderTransport('https://backend.example');
        const row = {
            id: '42',
            cmd: 'https://media.example/first',
            use_http_tmp_link: 0,
            wowza_tmp_link: 0,
        };
        transport.request = async (_source, _route, params) => {
            if (params.action === 'get_all_channels') return { js: [] };
            if (params.p === 1) return { js: { data: [row, null] } };
            return {
                js: {
                    data:
                        later === 'empty'
                            ? []
                            : [
                                  {
                                      ...row,
                                      cmd:
                                          later === 'same'
                                              ? row.cmd
                                              : 'https://media.example/other',
                                  },
                              ],
                    ...(later === 'empty' ? {} : { total_items: 1 }),
                },
            };
        };
        const item = resolveFavoriteMedia(stalker, {
            ...address,
            content: { provider: 'stalker', kind: 'live', id: '42' },
        });
        assert(item);
        const provider = createProvider(
            stalker,
            transport,
            async () => undefined
        );
        try {
            const result = provider.resolve(item, new AbortController().signal);
            if (later === 'same') assert.equal((await result).url, row.cmd);
            else
                await assert.rejects(
                    result,
                    later === 'empty' ? /unavailable/i : /ambiguous/i
                );
        } finally {
            provider.dispose();
        }
    });
