import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    ProviderTransport,
    resolveFavoriteMedia,
} from '@iptvnator/tv/data-access';
import {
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
