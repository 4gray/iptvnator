import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    ProviderTransport,
    resolveFavoriteMedia,
} from '@iptvnator/tv/data-access';
import {
    xtreamFavoriteHints,
    xtreamFavoriteIdentityConflicts,
    type Source,
} from '@iptvnator/tv/util';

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

test('a matching year cannot lend a different Xtream title its playback URL', async () => {
    const item = resolveFavoriteMedia(
        source,
        {
            ...address,
            content: { provider: 'xtream', kind: 'movie', id: '42' },
        },
        { releaseYear: '2020' }
    );
    assert(item);
    const rows = [
        {
            stream_id: 42,
            year: '2020',
            direct_source: 'https://media.example/original.mp4',
        },
        {
            stream_id: 42,
            year: '2021',
            tmdb_id: 200,
            direct_source: 'https://media.example/replacement.mp4',
        },
    ];
    const withoutSharedTmdb = [rows[0], { ...rows[1], tmdb_id: undefined }];
    for (const order of [
        rows,
        [...rows].reverse(),
        withoutSharedTmdb,
        [...withoutSharedTmdb].reverse(),
    ]) {
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) =>
            params.action === 'get_vod_info'
                ? {
                      info: { tmdb_id: 200 },
                      movie_data: {
                          stream_id: 42,
                          direct_source:
                              'https://media.example/replacement.mp4',
                      },
                  }
                : order;
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        try {
            await assert.rejects(
                provider.resolve(item, new AbortController().signal),
                /no longer matches/
            );
        } finally {
            provider.dispose();
        }
    }
});

test('colliding Xtream titles require a separately identified catalog URL', async () => {
    const item = resolveFavoriteMedia(
        source,
        {
            ...address,
            content: { provider: 'xtream', kind: 'movie', id: '42' },
        },
        { tmdbId: '100', releaseYear: '2020' }
    );
    assert(item);
    const original = 'https://media.example/original.mp4';
    const replacement = 'https://media.example/replacement.mp4';
    for (const [direct, competingUrl] of [
        [original, replacement],
        ['https://MEDIA.example/replacement.mp4', replacement],
        [undefined, replacement],
        [undefined, undefined],
    ] as const) {
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) => {
            if (params.action === 'get_vod_info') {
                if (!competingUrl) throw new Error('Details unavailable');
                return {
                    movie_data: { stream_id: 42, direct_source: replacement },
                };
            }
            return [
                {
                    stream_id: 42,
                    year: 2021,
                    tmdb_id: 200,
                    direct_source: competingUrl,
                    container_extension: 'mp4',
                },
                {
                    stream_id: 42,
                    year: 2020,
                    tmdb_id: 100,
                    container_extension: 'mp4',
                },
                {
                    stream_id: 42,
                    year: 2020,
                    tmdb_id: 100,
                    direct_source: direct,
                    container_extension: 'mp4',
                },
            ];
        };
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        try {
            const playback = provider.resolve(
                item,
                new AbortController().signal
            );
            if (direct === original)
                assert.equal((await playback).url, original);
            else await assert.rejects(playback, /no longer matches/);
        } finally {
            provider.dispose();
        }
    }
});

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

for (const fresh of [false, true])
    test(`a sparse catalog URL cannot borrow another row's confirmation of fresh Xtream identity (${fresh})`, async () => {
        for (const reverse of [false, true]) {
            const transport = new ProviderTransport('https://backend.example');
            const catalog = [
                {
                    stream_id: 42,
                    year: '2020',
                    direct_source: 'https://media.example/unverified',
                },
                { stream_id: 42, tmdb_id: 100, year: '2020' },
            ];
            transport.request = async (_source, _route, params) =>
                params.action === 'get_vod_info'
                    ? {
                          info: { tmdb_id: 100, year: '2020' },
                          movie_data: {
                              stream_id: 42,
                              ...(fresh
                                  ? {
                                        direct_source:
                                            'https://media.example/verified',
                                    }
                                  : {}),
                          },
                      }
                    : reverse
                      ? [...catalog].reverse()
                      : catalog;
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
                const result = provider.resolve(
                    item,
                    new AbortController().signal
                );
                if (fresh)
                    assert.equal(
                        (await result).url,
                        'https://media.example/verified'
                    );
                else
                    await assert.rejects(
                        result,
                        /no complete stream|unavailable|nothing_to_play/i
                    );
            } finally {
                provider.dispose();
            }
        }
    });

test('positive zero-padded Xtream hints retain identity while zero placeholders use the next alias', () => {
    for (const tmdb_id of ['000100', '00100', '100', 100]) {
        const hints = xtreamFavoriteHints({ tmdb_id });
        assert.equal(hints.tmdbId, '100');
        assert.equal(
            xtreamFavoriteIdentityConflicts(
                { tmdbId: '000100' },
                { tmdbId: '200' }
            ),
            true
        );
        assert.equal(
            xtreamFavoriteIdentityConflicts(hints, { tmdbId: '000100' }),
            false
        );
    }
    for (const tmdb_id of ['0', '0000', '', '9007199254740992'])
        assert.equal(
            xtreamFavoriteHints({ tmdb_id, tmdb: '000200' }).tmdbId,
            '200'
        );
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
