import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    ProviderTransport,
    resolveFavoriteMedia,
} from '@iptvnator/tv/data-access';
import type { Source } from '@iptvnator/tv/util';

const source: Source = {
    id: 'synthetic-tv-source',
    libraryId: 'synthetic-library',
    provider: 'xtream',
    name: 'Synthetic provider',
    url: 'https://provider.example',
    username: 'synthetic',
    password: 'fixture',
};
const signal = new AbortController().signal;

function favorite(snapshot: { releaseYear: string; tmdbId?: string }) {
    const item = resolveFavoriteMedia(
        source,
        {
            instanceId: 'synthetic-server',
            sourceId: 'synthetic-library',
            sourceIncarnation: 'first',
            scope: 'shared',
            content: { provider: 'xtream', kind: 'movie', id: '42' },
        },
        snapshot
    );
    assert(item);
    return item;
}

test('missing playback fields in Xtream details preserve the verified catalog fallback', async () => {
    const item = favorite({ releaseYear: '2020', tmdbId: '100' });
    const transport = new ProviderTransport('https://backend.example');
    let details: unknown;
    transport.request = async (_source, _route, params) => {
        if (params.action === 'get_vod_info') {
            if (!details) throw new Error('Details unavailable');
            return details;
        }
        assert.equal(params.action, 'get_vod_streams');
        return [
            {
                stream_id: 42,
                tmdb_id: 100,
                year: 2020,
                container_extension: 'mp4',
            },
            {
                stream_id: 42,
                tmdb_id: 200,
                year: 2021,
                direct_source: 'https://media.example/distinct.mp4',
            },
        ];
    };
    const provider = createProvider(source, transport, async () => undefined);
    try {
        for (const response of [
            undefined,
            { info: [], movie_data: [] },
            { movie_data: { stream_id: 42, container_extension: '.mp4' } },
        ]) {
            details = response;
            assert.equal(
                (await provider.resolve(item, signal)).url,
                'https://provider.example/movie/synthetic/fixture/42.mp4'
            );
        }
    } finally {
        provider.dispose();
    }
});

test('conflicting Xtream rows cannot share the same effective playback URL', async () => {
    const item = favorite({ releaseYear: '2020', tmdbId: '100' });
    const direct = {
        direct_source:
            'https://provider.example/movie/synthetic/fixture/42.mp4#t=1',
    };
    const generated = { container_extension: 'mp4' };
    for (const [savedSource, otherSource] of [
        [generated, direct],
        [direct, generated],
    ]) {
        const rows = [
            { stream_id: 42, tmdb_id: 100, year: 2020, ...savedSource },
            { stream_id: 42, tmdb_id: 200, year: 2021, ...otherSource },
        ];
        for (const catalog of [rows, [...rows].reverse()]) {
            const transport = new ProviderTransport('https://backend.example');
            transport.request = async (_source, _route, params) => {
                if (params.action === 'get_vod_info')
                    throw new Error('Details unavailable');
                assert.equal(params.action, 'get_vod_streams');
                return catalog;
            };
            const provider = createProvider(
                source,
                transport,
                async () => undefined
            );
            try {
                await assert.rejects(
                    provider.resolve(item, signal),
                    /no longer matches/
                );
            } finally {
                provider.dispose();
            }
        }
    }
});

for (const useDetails of [true, false])
    test(`Xtream skips an unusable extension before selecting a ${useDetails ? 'detail' : 'catalog'} URL`, async () => {
        const item = favorite({ releaseYear: '2020' });
        const usable = 'https://media.example/verified.mp4';
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) => {
            if (params.action === 'get_vod_info') {
                if (!useDetails) throw new Error('Details unavailable');
                return {
                    movie_data: { stream_id: 42, direct_source: usable },
                    info: { year: 2020 },
                };
            }
            assert.equal(params.action, 'get_vod_streams');
            return [
                { stream_id: 42, year: 2020, container_extension: '.mp4' },
                ...(useDetails
                    ? []
                    : [{ stream_id: 42, year: 2020, direct_source: usable }]),
            ];
        };
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        try {
            assert.equal((await provider.resolve(item, signal)).url, usable);
        } finally {
            provider.dispose();
        }
    });
