import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { useCatalog } from '@iptvnator/tv/feature';
import type { Catalog, Kind, ProviderClient } from '@iptvnator/tv/util';
import { browser } from './dom';

type Route = Parameters<typeof useCatalog>[0];
const route = (view: Route['view'], kind: Kind, query = ''): Route => ({
    view,
    kind,
    query,
    category: '',
    page: 0,
});
const catalogue = (title: string): Catalog => ({
    items: [
        {
            id: title,
            sourceId: 'source',
            providerId: '1',
            kind: 'movie',
            title,
            raw: {},
        },
    ],
    total: 1,
    page: 0,
    categories: [],
});

const flush = () =>
    act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 220));
    });

test('blank Search stays lazy, clearing cancels and cannot show a stale page', async (t) => {
    browser(t);
    const calls: { kind: Kind; query: string; signal: AbortSignal }[] = [];
    let release!: (value: Catalog) => void;
    const held = new Promise<Catalog>((resolve) => {
        release = resolve;
    });
    const client = {
        catalog: async (
            kind: Kind,
            _category: string,
            _page: number,
            query: string,
            signal: AbortSignal
        ) => {
            calls.push({ kind, query, signal });
            // Simulate an old provider that does not honor cancellation.
            return query === 'matrix' ? held : catalogue(query || kind);
        },
    } as unknown as ProviderClient;
    let grid!: ReturnType<typeof useCatalog>;
    let focused = 0;
    function Grid(props: { route: Route }) {
        grid = useCatalog(
            props.route,
            { current: client },
            1,
            'source',
            () => focused++,
            'recent'
        );
        return null;
    }
    const root = document.createElement('div');
    const show = async (path: Route) => {
        await act(() => render(h(Grid, { route: path }), root));
        await flush();
    };
    try {
        await show(route('search', 'movie'));
        assert.equal(calls.length, 0, 'opening Search does not fetch a list');
        await act(() => {
            grid.loadMore();
            grid.reloadCatalog();
        });
        await flush();
        assert.equal(calls.length, 0);
        await show(route('search', 'series', '   '));
        assert.equal(
            calls.length,
            0,
            'whitespace and content switches remain lazy'
        );
        await show(route('search', 'movie', 'matrix'));
        assert.equal(calls.length, 1);
        assert.equal(grid.catalogBusy, true);
        const beforeClear = focused;
        await show(route('search', 'movie'));
        assert.equal(calls[0].signal.aborted, true);
        assert.equal(grid.catalogBusy, false);
        assert.equal(grid.catalog.items.length, 0);
        assert.equal(grid.hasMore, false);
        assert.equal(grid.catalogError, '');
        release(catalogue('Stale result'));
        await flush();
        assert.equal(calls.length, 1);
        assert.equal(grid.catalog.items.length, 0);
        assert.equal(focused, beforeClear);
        await show(route('search', 'movie', 'alien'));
        assert.equal(calls[1].query, 'alien');
        assert.deepEqual(
            grid.catalog.items.map((item) => item.title),
            ['alien']
        );
        for (const [view, kind] of [
            ['movies', 'movie'],
            ['series', 'series'],
            ['live', 'live'],
        ] as const) {
            await show(route(view, kind));
            assert.equal(calls.at(-1)?.kind, kind);
            assert.equal(calls.at(-1)?.query, '');
            assert.equal(grid.catalog.items.length, 1);
        }
        // Movies and blank movie Search have the same query key: hide prior items.
        await show(route('movies', 'movie'));
        const before = calls.length;
        await show(route('search', 'movie'));
        assert.equal(calls.length, before);
        assert.equal(grid.catalog.items.length, 0);
    } finally {
        await act(() => render(null, root));
    }
});
