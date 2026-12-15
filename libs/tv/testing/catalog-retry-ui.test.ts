import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { ProviderRequestError } from '@iptvnator/tv/data-access';
import { useCatalog } from '@iptvnator/tv/feature';
import type { Kind, ProviderClient } from '@iptvnator/tv/util';
import { browser } from './dom';
import {
    lists,
    MemoryStore,
    movie,
    provider,
    settle,
} from './catalog-fixtures';
const route = (kind: 'movie' | 'series') =>
    ({
        view: kind === 'movie' ? 'movies' : 'series',
        kind,
        category: '',
        page: 0,
        query: '',
    }) as Parameters<typeof useCatalog>[0];
const titles = (kind: Kind, page: number) =>
    Array.from({ length: 60 }, (_, i) => ({
        id: `${kind}-${page * 60 + i}`,
        kind,
        title: `Title ${page * 60 + i}`,
        sourceId: 'source',
        providerId: String(page * 60 + i),
        raw: {},
    }));
test('Retry loading downloads a list refused for its size once more, one request per press', async (t) => {
    browser(t);
    let reply: 'refuse' | 'fail' | 'list' = 'refuse';
    const { client, calls } = provider(new MemoryStore(), async () => {
        if (reply === 'refuse')
            throw new ProviderRequestError(
                413,
                false,
                false,
                false,
                'PROVIDER_RESPONSE_TOO_LARGE'
            );
        if (reply === 'fail') throw new ProviderRequestError(503, true);
        return [movie('Fits now', 1)];
    });
    let grid: ReturnType<typeof useCatalog> | undefined;
    function Grid() {
        grid = useCatalog(
            {
                view: 'movies',
                kind: 'movie',
                category: '',
                page: 0,
                query: '',
            },
            { current: client },
            1,
            'source',
            () => undefined,
            'recent'
        );
        return null;
    }
    const flush = () =>
        act(async () => {
            for (let i = 0; i < 6; i++) await settle();
        });
    const root = document.createElement('div');
    await act(() => render(h(Grid, {}), root));
    await flush();
    assert.match(grid?.catalogError ?? '', /too large/);
    assert.equal(lists(calls).length, 1);
    // The home server's limit was raised, but the provider fails this time.
    reply = 'fail';
    grid?.loadMore();
    await flush();
    assert.equal(lists(calls).length, 2, 'one press, one request');
    assert.match(grid?.catalogError ?? '', /Could not load titles/);
    reply = 'list';
    grid?.loadMore();
    await flush();
    assert.equal(lists(calls).length, 3);
    assert.equal(grid?.catalogError, '');
    assert.deepEqual(
        grid?.catalog.items.map((item) => item.title),
        ['Fits now']
    );
    await act(() => render(null, root));
    client.dispose();
});

test('a Retry loading that lands after the viewer left leaves the next grid alone', async (t) => {
    browser(t);
    let hold: Promise<void> | undefined;
    let refuse = true;
    const sizeRefusal = () =>
        new ProviderRequestError(
            413,
            false,
            false,
            false,
            'PROVIDER_RESPONSE_TOO_LARGE'
        );
    const client = {
        forgetRefusal: () => undefined,
        update: async () => {
            await hold;
            return true;
        },
        async catalog(kind: Kind, _category: string, page: number) {
            if (kind === 'movie') {
                await hold;
                if (refuse) throw sizeRefusal();
            }
            return {
                items: titles(kind, page),
                total: 600,
                page,
                categories: [],
            };
        },
    } as unknown as ProviderClient;
    let grid: ReturnType<typeof useCatalog> | undefined;
    function Grid(props: { kind: 'movie' | 'series' }) {
        grid = useCatalog(
            route(props.kind),
            { current: client },
            1,
            'source',
            () => undefined,
            'recent'
        );
        return null;
    }
    const flush = () =>
        act(async () => {
            for (let i = 0; i < 6; i++) await settle();
        });
    const root = document.createElement('div');
    await act(() => render(h(Grid, { kind: 'movie' }), root));
    await flush();
    assert.match(grid?.catalogError ?? '', /too large/);
    // Retry loading, and the list takes its time.
    let release!: () => void;
    hold = new Promise((resolve) => (release = resolve));
    refuse = false;
    grid?.loadMore();
    await flush();
    // The viewer opens Series meanwhile and scrolls to a second page.
    await act(() => render(h(Grid, { kind: 'series' }), root));
    await flush();
    grid?.loadMore();
    await flush();
    assert.equal(grid?.catalog.items.length, 120);
    hold = undefined;
    release();
    await flush();
    assert.equal(grid?.catalog.items.length, 120, 'Series keeps its pages');
    assert.ok(grid?.catalog.items.every((item) => item.kind === 'series'));
    await act(() => render(null, root));
});

// Settings keeps the grid's key, so only the grid becoming inactive tells.
for (const next of ['series', 'settings'] as const)
    test(`a list that fails after the viewer opened ${next} starts no reconnect`, async (t) => {
        browser(t);
        let fail!: () => void;
        const client = {
            async catalog(kind: Kind, _category: string, page: number) {
                if (kind === 'movie')
                    await new Promise<void>((_resolve, reject) => {
                        fail = () =>
                            reject(new ProviderRequestError(503, true));
                    });
                return {
                    items: titles(kind, page),
                    total: 60,
                    page,
                    categories: [],
                };
            },
        } as unknown as ProviderClient;
        const reports: string[] = [];
        let grid: ReturnType<typeof useCatalog> | undefined;
        function Grid(props: { view: 'movies' | 'series' | 'settings' }) {
            grid = useCatalog(
                props.view === 'series'
                    ? route('series')
                    : { ...route('movie'), view: props.view },
                { current: client },
                1,
                'source',
                () => undefined,
                'recent',
                (message) => {
                    if (message) reports.push(message);
                }
            );
            return null;
        }
        const root = document.createElement('div');
        await act(() => render(h(Grid, { view: 'movies' }), root));
        await settle();
        // Movies fails after the next screen rendered, before the grid's effects run.
        render(h(Grid, { view: next }), root);
        fail();
        await settle();
        await act(() => render(h(Grid, { view: next }), root));
        await act(async () => {
            for (let i = 0; i < 6; i++) await settle();
        });
        assert.deepEqual(reports, [], `${next} shows no connection problem`);
        assert.equal(grid?.catalogError, '');
        if (next === 'series')
            assert.equal(grid?.catalog.items[0]?.kind, 'series');
        await act(() => render(null, root));
    });
