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
        await new Promise((resolve) => setTimeout(resolve, 370));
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
            return query === 'held-041' ? held : catalogue(query || kind);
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
        await show(route('search', 'movie', 'held-041'));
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
        await show(route('search', 'movie', 'sample-042'));
        assert.equal(calls[1].query, 'sample-042');
        assert.deepEqual(
            grid.catalog.items.map((item) => item.title),
            ['sample-042']
        );
        const beforeBlank = calls.length;
        await show(route('search', 'movie'));
        assert.equal(calls.length, beforeBlank);
        assert.equal(
            grid.catalog.items.length,
            0,
            'clearing a committed global result is immediate'
        );
        assert.equal(grid.catalogRetaining, false);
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
test('rapid catalogue edits debounce, clearing cancels, and stale results never take focus', async (t) => {
    browser(t);
    const calls: { query: string; signal: AbortSignal }[] = [];
    let release!: (value: Catalog) => void;
    const client = {
        catalog: async (
            _kind: Kind,
            _category: string,
            _page: number,
            query: string,
            signal: AbortSignal
        ) => {
            calls.push({ query, signal });
            return query === 'abc'
                ? new Promise<Catalog>((resolve) => {
                      release = resolve;
                  })
                : catalogue(query || 'browse');
        },
    } as unknown as ProviderClient;
    let grid!: ReturnType<typeof useCatalog>;
    let focus = 0;
    function Grid({ path }: { path: Route }) {
        grid = useCatalog(
            path,
            { current: client },
            1,
            'source',
            () => focus++,
            'recent'
        );
        return null;
    }
    const root = document.createElement('div');
    const show = (query: string) =>
        act(() =>
            render(h(Grid, { path: route('movies', 'movie', query) }), root)
        );
    try {
        await show('');
        await flush();
        assert.equal(calls.length, 1);
        await show('a');
        await show('ab');
        await show('abc');
        assert.equal(grid.catalogBusy, true);
        assert.equal(grid.catalogRetaining, true);
        assert.deepEqual(
            grid.catalog.items.map((item) => item.title),
            ['browse']
        );
        assert.equal(grid.hasMore, false);
        assert.equal(calls.length, 1);
        await act(() => {
            grid.loadMore();
            grid.reloadCatalog();
        });
        assert.equal(
            calls.length,
            1,
            'paging and refresh cannot bypass debounce'
        );
        await flush();
        assert.equal(calls.length, 2);
        assert.equal(calls[1].query, 'abc');
        assert.equal(grid.catalogRetaining, true);
        assert.deepEqual(
            grid.catalog.items.map((item) => item.title),
            ['browse']
        );
        const oldFocus = focus;
        await show('');
        assert.ok(calls[1].signal.aborted);
        assert.equal(grid.catalogRetaining, true);
        await show('déjà');
        assert.equal(
            calls.length,
            2,
            'temporary empty query did not fetch full catalogue'
        );
        release(catalogue('stale'));
        await flush();
        assert.equal(focus, oldFocus + 1);
        assert.equal(calls[2].query, 'déjà');
        assert.deepEqual(
            grid.catalog.items.map((x) => x.title),
            ['déjà']
        );
    } finally {
        await act(() => render(null, root));
    }
});

test('retained committed results are fenced by exact view, source, category, sort, readiness and selection revision', async (t) => {
    browser(t);
    type Projection = Parameters<typeof useCatalog>[7];
    type Sort = Parameters<typeof useCatalog>[5];
    const selection = (
        fence: string,
        scope: NonNullable<Projection>['scope'] = 'shared'
    ): Projection => ({
        etag: fence,
        fence,
        scope,
        restricted: true,
        allows: () => true,
    });
    type Props = {
        path: Route;
        source: string;
        ready: number;
        sort: Sort;
        selection?: Projection;
    };
    const base: Props = {
        path: route('movies', 'movie'),
        source: 'source',
        ready: 1,
        sort: 'recent',
        selection: selection('initial'),
    };
    let grid!: ReturnType<typeof useCatalog>;
    let release: ((catalogue: Catalog) => void) | undefined;
    let activeSignal: AbortSignal | undefined;
    const client = {
        async catalog(
            _kind: Kind,
            _category: string,
            _page: number,
            query: string,
            signal: AbortSignal
        ) {
            if (query === 'held') {
                activeSignal = signal;
                return new Promise<Catalog>((resolve) => {
                    release = resolve;
                });
            }
            return catalogue(query || 'initial');
        },
    } as unknown as ProviderClient;
    function Grid(props: Props) {
        grid = useCatalog(
            props.path,
            { current: client },
            props.ready,
            props.source,
            () => undefined,
            props.sort,
            undefined,
            props.selection
        );
        return null;
    }
    const root = document.createElement('div');
    const show = (props: Props) => act(() => render(h(Grid, props), root));
    try {
        // Recreate a committed base after each independent scope mutation.
        for (const changed of [
            { ...base, source: 'other' },
            { ...base, ready: 2 },
            { ...base, ready: 0 },
            { ...base, sort: 'title' as Sort },
            { ...base, path: { ...base.path, category: 'other' } },
            { ...base, path: route('series', 'series') },
            { ...base, path: route('search', 'movie') },
            { ...base, selection: selection('new-fence') },
            { ...base, selection: selection('initial', 'profile:fixture') },
        ]) {
            await show(base);
            await flush();
            assert.equal(grid.catalog.items[0]?.title, 'initial');
            const key = grid.catalogKey;
            await show({ ...base, path: { ...base.path, query: 'held' } });
            assert.equal(grid.catalog.items[0]?.title, 'initial');
            assert.equal(grid.catalogKey, key);
            assert.equal(grid.hasMore, false);
            await flush();
            assert.equal(grid.catalog.items[0]?.title, 'initial');
            assert.ok(activeSignal && !activeSignal.aborted);
            const previousRelease = release!;
            await show({
                ...changed,
                path: { ...changed.path, query: 'replacement' },
            });
            assert.equal(
                grid.catalog.items.length,
                0,
                'different scope must not display retained rows'
            );
            assert.equal(grid.catalogRetaining, false);
            assert.ok(activeSignal.aborted);
            previousRelease(catalogue('obsolete'));
            await flush();
            assert.ok(
                grid.catalog.items.every((item) => item.title !== 'obsolete')
            );
        }
    } finally {
        release?.(catalogue('retired'));
        await act(() => render(null, root));
    }
});
