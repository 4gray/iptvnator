import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import {
    createProvider,
    findFilmographyTitle,
    ProviderTransport,
} from '@iptvnator/tv/data-access';
import { useCatalog } from '@iptvnator/tv/feature';
import type {
    CategoryProjection,
    ProviderClient,
    Media,
} from '@iptvnator/tv/util';
import { provider, rows } from './xtream-catalog-fixtures';
import { browser } from './dom';
import { settle } from './catalog-fixtures';

const signal = new AbortController().signal;
const choose = (etag: string, ...ids: string[]): CategoryProjection => ({
    etag,
    fence: etag,
    scope: 'shared',
    restricted: true,
    allows: (id) => ids.includes(id),
});

test('Xtream selects before search, total, paging; exact section metadata remains editable', async () => {
    const { client, actions, store } = provider();
    const selected = choose('"first"', '2');
    try {
        const first = await client.catalog(
            'movie',
            '',
            0,
            'Movie',
            signal,
            'title',
            selected
        );
        const second = await client.catalog(
            'movie',
            '',
            1,
            'Movie',
            signal,
            'title',
            selected
        );
        assert.equal(first.total, 75);
        assert.equal(first.items.length, 40);
        assert.equal(second.items.length, 35);
        assert.ok(
            [...first.items, ...second.items].every((m) => m.category === '2')
        );
        assert.deepEqual(
            first.categories.map((c) => c.id),
            ['2']
        );
        assert.equal(
            (
                await client.catalog(
                    'movie',
                    '1',
                    0,
                    'Movie',
                    signal,
                    'title',
                    selected
                )
            ).total,
            0
        );
        assert.deepEqual(
            (await client.catalogCategories!('movie', signal)).map((c) => c.id),
            ['1', '2']
        );
        const changed = await client.catalog(
            'movie',
            '',
            0,
            'Movie',
            signal,
            'title',
            choose('"second"', '1')
        );
        assert.equal(changed.total, 75);
        assert.ok(changed.items.every((m) => m.category === '1'));
        assert.equal(
            (
                await client.catalog(
                    'movie',
                    '',
                    0,
                    '',
                    signal,
                    'title',
                    choose('"none"')
                )
            ).total,
            0
        );
        assert.equal(
            (await client.catalog('movie', '', 0, '', signal, 'title')).total,
            rows.length
        );
        assert.equal(store.reads, 1);
        assert.ok(!actions.includes('get_vod_streams'));
    } finally {
        client.dispose();
    }
});

test('M3U exact group across Live and VOD, not casefolded; raw rows retained and ungrouped excluded by selected-only', async () => {
    const items = Array.from({ length: 150 }, (_, i) => ({
        name: 'Wanted ' + i,
        url: 'https://media.invalid/movie/' + i + '.mp4',
        group: { title: i < 70 ? 'FR' : i < 140 ? 'fr' : '' },
    }));
    const source = {
        id: 'm3u-synthetic',
        name: 'Test',
        provider: 'm3u' as const,
        url: 'https://playlist.invalid/',
    };
    class Transport extends ProviderTransport {
        calls = 0;
        async request() {
            this.calls++;
            return { playlist: { items } };
        }
    }
    const transport = new Transport('https://backend.invalid');
    const client = createProvider(source, transport, async () => undefined);
    try {
        await client.connect(signal);
        const selected = choose('"first"', 'FR');
        const first = await client.catalog(
            'movie',
            '',
            0,
            'Wanted',
            signal,
            'title',
            selected
        );
        const second = await client.catalog(
            'movie',
            '',
            1,
            'Wanted',
            signal,
            'title',
            selected
        );
        assert.equal(first.total, 70);
        assert.equal(first.items.length, 40);
        assert.equal(second.items.length, 30);
        assert.ok(
            [...first.items, ...second.items].every((m) => m.category === 'FR')
        );
        assert.deepEqual(
            (await client.catalogCategories!('live', signal)).map((c) => c.id),
            ['FR', 'fr', '']
        );
        assert.equal(
            (
                await client.catalog(
                    'movie',
                    'fr',
                    0,
                    'Wanted',
                    signal,
                    'title',
                    selected
                )
            ).total,
            0
        );
        assert.equal(
            (
                await client.catalog(
                    'movie',
                    '',
                    0,
                    'Wanted',
                    signal,
                    'title',
                    choose('"other"', 'fr')
                )
            ).total,
            70
        );
        assert.equal(
            (await client.catalog('movie', '', 0, 'Wanted', signal, 'title'))
                .total,
            150
        );
        assert.equal(transport.calls, 1);
    } finally {
        client.dispose();
    }
});

test('mounted TV catalogue retires an old preference request and cannot append its late results', async (t) => {
    browser(t);
    let finish: ((value: unknown) => void) | undefined;
    const requested: {
        selection?: CategoryProjection;
        signal: AbortSignal;
        page: number;
    }[] = [];
    const title = (name: string): Media => ({
        id: name,
        sourceId: 'source',
        kind: 'movie',
        providerId: name,
        title: name,
        raw: {},
    });
    const result = (name: string) => ({
        items: [title(name)],
        total: 1,
        page: 0,
        categories: [],
    });
    const client = {
        async catalog(
            _kind: unknown,
            _category: unknown,
            page: number,
            _query: unknown,
            owned: AbortSignal,
            _sort: unknown,
            selection?: CategoryProjection
        ) {
            requested.push({ selection, signal: owned, page });
            if (selection?.etag === '"old"')
                return new Promise((resolve) => {
                    finish = resolve;
                });
            return result('Visible');
        },
    } as unknown as ProviderClient;
    let grid: ReturnType<typeof useCatalog> | undefined;
    function Grid({ selection }: { selection: CategoryProjection }) {
        grid = useCatalog(
            { view: 'movies', kind: 'movie', category: '', page: 0, query: '' },
            { current: client },
            1,
            'source',
            () => undefined,
            'recent',
            () => undefined,
            selection
        );
        return null;
    }
    const root = document.createElement('div');
    const flush = () =>
        act(async () => {
            for (let i = 0; i < 5; i++) await settle();
        });
    await act(() =>
        render(h(Grid, { selection: choose('"old"', 'old') }), root)
    );
    await flush();
    assert.ok(finish);
    await act(() =>
        render(h(Grid, { selection: choose('"new"', 'new') }), root)
    );
    await flush();
    assert.equal(requested[0].signal.aborted, true);
    assert.equal(requested[1].page, 0);
    assert.deepEqual(
        grid?.catalog.items.map((m) => m.title),
        ['Visible']
    );
    finish!(result('Hidden stale'));
    await flush();
    assert.deepEqual(
        grid?.catalog.items.map((m) => m.title),
        ['Visible']
    );
    await act(() => render(null, root));
});

test('Stalker restrictive preference never returns raw unfiltered provider page', async () => {
    class Transport extends ProviderTransport {
        calls = 0;
        async request(
            _source: unknown,
            _route: unknown,
            params: Record<string, string | number>
        ) {
            this.calls++;
            return params.action === 'get_categories'
                ? { js: [{ id: '7', title: 'Category' }] }
                : {
                      js: {
                          data: [{ id: '1', name: 'Title' }],
                          max_page_items: 1,
                          total_items: 1,
                      },
                  };
        }
    }
    const transport = new Transport('https://backend.invalid');
    const client = createProvider(
        {
            id: 'stalker',
            name: 'Synthetic',
            provider: 'stalker',
            url: 'https://provider.invalid',
            endpoint: 'https://provider.invalid',
            full: false,
        },
        transport,
        async () => undefined
    );
    try {
        await assert.rejects(
            client.catalog(
                'movie',
                '',
                0,
                '',
                signal,
                'title',
                choose('"none"')
            ),
            /Selected categories are not supported/
        );
        assert.equal(transport.calls, 0);
        const legacy = await client.catalog('movie', '', 0, '', signal);
        assert.equal(legacy.total, 1);
    } finally {
        client.dispose();
    }
});

test('filmography respects active profile categories across paged Xtream matches', async () => {
    const title = 'Synthetic duplicate';
    const { client } = provider(
        undefined,
        rows.map((row) => ({ ...row, name: title }))
    );
    const credit = {
        tmdbId: 701,
        title,
        mediaType: 'movie' as const,
        year: null,
        posterUrl: null,
        character: null,
        crewJob: null,
    };
    try {
        const result = await findFilmographyTitle(
            client,
            'xtream',
            credit,
            signal,
            {
                movie: {
                    ...choose('"profile"', '2'),
                    scope: 'profile:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                },
            }
        );
        assert.equal(result.status, 'choices');
        assert.equal(result.items.length, 75);
        assert.ok(result.items.every((item) => item.category === '2'));
    } finally {
        client.dispose();
    }
});
