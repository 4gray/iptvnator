import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    createProvider,
    findFilmographyTitle,
    findParentSeries,
    ProviderTransport,
} from '@iptvnator/tv/data-access';
import { identity, type Media, type Source } from '@iptvnator/tv/util';

class Transport extends ProviderTransport {
    constructor() {
        super('https://backend.invalid');
    }
    async request(
        _source: Source,
        _route: 'xtream' | 'stalker' | 'parse',
        params: Record<string, string | number>
    ) {
        return params.action === 'get_vod_streams'
            ? [
                  {
                      stream_id: 42,
                      name: 'Spider Man (2002)',
                      year: '2002',
                      category_id: 'films',
                  },
              ]
            : [];
    }
}
for (const providerType of ['xtream', 'm3u'] as const) {
    test(`filmography ${providerType} normalizes punctuation before local catalog filtering`, async () => {
        const source: Source = {
            id: 'source',
            name: 'Fixture',
            provider: providerType,
            url: 'https://provider.invalid',
            username: 'fixture',
            password: 'fixture',
            m3uItems: [
                {
                    name: 'Spider Man (2002)',
                    url: 'https://media.invalid/film.mp4',
                    group: { title: 'films' },
                },
            ],
        };
        const client = createProvider(
            source,
            new Transport(),
            async () => undefined
        );
        const signal = new AbortController().signal;
        try {
            if (providerType === 'm3u') await client.connect(signal);
            const result = await findFilmographyTitle(
                client,
                source.id,
                {
                    tmdbId: 557,
                    title: 'Spider-Man',
                    mediaType: 'movie',
                    year: 2002,
                    character: null,
                    crewJob: null,
                    posterUrl: null,
                },
                signal
            );
            assert.equal(result.status, 'found');
            assert.equal(
                result.status === 'found' && result.item.title,
                'Spider Man (2002)'
            );
            const empty = await client.catalog(
                'movie',
                '',
                0,
                'Unrelated Film',
                signal
            );
            assert.equal(empty.total, 0);
        } finally {
            client.dispose();
        }
    });
}

test('M3U release tags reject the wrong remake without treating canonical numeric titles as release years', async () => {
    const source: Source = {
        id: 'source',
        name: 'Fixture',
        provider: 'm3u',
        url: 'https://provider.invalid/list.m3u',
        m3uItems: [
            'Dune (2021)',
            'Dune [2021]',
            'Dune {2021}',
            'Blade Runner 2049',
        ].map((name, index) => ({
            name,
            url: `https://media.invalid/film-${index}.mp4`,
        })),
    };
    const client = createProvider(
        source,
        new Transport(),
        async () => undefined
    );
    const signal = new AbortController().signal;
    const credit = {
        tmdbId: 841,
        title: 'Dune',
        mediaType: 'movie' as const,
        year: 1984,
        character: null,
        crewJob: null,
        posterUrl: null,
    };
    try {
        await client.connect(signal);
        assert.equal(
            (await findFilmographyTitle(client, source.id, credit, signal))
                .status,
            'missing'
        );
        const modern = await findFilmographyTitle(
            client,
            source.id,
            { ...credit, year: 2021 },
            signal
        );
        assert.equal(modern.status, 'choices');
        assert.equal(modern.status === 'choices' && modern.items.length, 3);
        assert.equal(
            (
                await findFilmographyTitle(
                    client,
                    source.id,
                    { ...credit, title: 'Blade Runner 2049', year: 2017 },
                    signal
                )
            ).status,
            'found'
        );
    } finally {
        client.dispose();
    }
});

test('the real Xtream adapter supplies all 1200 matching rows to title lookups on forty-title pages', async () => {
    let moviePages = 0;
    let seriesPages = 0;
    class LongCatalogTransport extends ProviderTransport {
        async request(
            _source: Source,
            _route: 'xtream' | 'stalker' | 'parse',
            params: Record<string, string | number>
        ) {
            if (params.action === 'get_vod_streams')
                return Array.from({ length: 1200 }, (_, i) => ({
                    stream_id: i + 1,
                    name:
                        i === 1199
                            ? 'Synthetic Film'
                            : 'Synthetic Film extra ' + i,
                    year: '2020',
                }));
            if (params.action === 'get_series')
                return Array.from({ length: 1200 }, (_, i) => ({
                    series_id: i + 1,
                    name: 'Synthetic Series',
                }));
            if (params.action === 'get_vod_categories') moviePages++;
            if (params.action === 'get_series_categories') seriesPages++;
            return [];
        }
    }
    const source: Source = {
        id: 'lookup-boundary',
        name: 'Synthetic provider',
        provider: 'xtream',
        url: 'https://provider.invalid',
    };
    const client = createProvider(
        source,
        new LongCatalogTransport('https://backend.invalid'),
        async () => undefined
    );
    const signal = new AbortController().signal;
    try {
        const match = await findFilmographyTitle(
            client,
            source.id,
            {
                tmdbId: 42,
                title: 'Synthetic Film',
                mediaType: 'movie',
                year: 2020,
                character: null,
                crewJob: null,
                posterUrl: null,
            },
            signal
        );
        assert.equal(match.status === 'found' && match.item.providerId, '1200');
        assert.equal(moviePages, 30);
        const episode: Media = {
            id: identity(source, 'episode', '1200:1:123'),
            parentId: identity(source, 'series', '1200'),
            providerId: '123',
            sourceId: source.id,
            kind: 'episode',
            title: 'Synthetic episode',
            seriesTitle: 'Synthetic Series',
            raw: {},
        };
        const parent = await findParentSeries(client, source, episode, signal);
        assert.equal(parent?.id, episode.parentId);
        assert.equal(seriesPages, 30);
    } finally {
        client.dispose();
    }
});
