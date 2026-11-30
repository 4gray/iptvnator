import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { useCatalog, useCatalogSync } from '@iptvnator/tv/feature';
import type { Kind, ProviderClient } from '@iptvnator/tv/util';
import { browser } from './dom';
import {
    first,
    held,
    MemoryStore,
    movie,
    NOW,
    OLD,
    provider,
    settle,
} from './catalog-fixtures';

test('Update now pressed while the list updates shows the new list once it lands', async (t) => {
    browser(t);
    const store = new MemoryStore();
    store.save('vod', { rows: [movie('Old', 1)], savedAt: OLD });
    const pending = held();
    const { client } = provider(store, pending.list);
    await first(client);
    let reloads = 0;
    let header: ReturnType<typeof useCatalogSync> | undefined;
    function Header() {
        header = useCatalogSync(client, 'movies', 'movie', () => reloads++);
        return null;
    }
    const root = document.createElement('div');
    await act(() => render(h(Header, {}), root));
    assert.equal(header?.status, 'Updating…');
    assert.equal(
        header?.busy,
        false,
        'a background update does not block the button'
    );
    await act(() => header?.update());
    assert.equal(header?.busy, true);
    await act(async () => {
        pending.release([movie('New', 2)]);
        await settle();
    });
    assert.equal(reloads, 1);
    assert.equal(header?.status, 'Up to date');
    assert.equal(header?.busy, false);
    assert.equal((await first(client)).items[0].title, 'New');
    await act(() => render(null, root));
    client.dispose();
});

test('each page’s Update now keeps its own busy state', async (t) => {
    browser(t);
    const store = new MemoryStore();
    store.save('vod', { rows: [movie('Old film', 1)], savedAt: NOW });
    store.save('series', {
        rows: [{ series_id: 1, name: 'Old show', category_id: '1' }],
        savedAt: NOW,
    });
    const releases: ((rows: unknown) => void)[] = [];
    const { client } = provider(
        store,
        () => new Promise((resolve) => releases.push(resolve))
    );
    await first(client);
    await client.catalog('series', '', 0, '', new AbortController().signal);
    let reloads = 0;
    let header: ReturnType<typeof useCatalogSync> | undefined;
    function Header({ view, kind }: { view: string; kind: Kind }) {
        header = useCatalogSync(client, view, kind, () => reloads++);
        return null;
    }
    const root = document.createElement('div');
    const show = (view: string, kind: Kind) =>
        act(() => render(h(Header, { view, kind }), root));
    await show('movies', 'movie');
    await act(() => header?.update());
    assert.equal(header?.busy, true);
    await show('series', 'series');
    assert.equal(header?.busy, false, 'Series does not wait for Movies');
    await act(() => header?.update());
    assert.equal(header?.busy, true);
    await show('movies', 'movie');
    assert.equal(header?.busy, true, 'Movies is still updating');
    await act(async () => {
        releases[0]([movie('New film', 2)]);
        await settle();
    });
    assert.equal(header?.busy, false);
    assert.equal(reloads, 1);
    await show('series', 'series');
    assert.equal(header?.busy, true, 'Series downloads after the movie list');
    await act(async () => {
        for (let i = 0; i < 20 && !releases[1]; i++) await settle();
        releases[1]([{ series_id: 2, name: 'New show', category_id: '1' }]);
        await settle();
    });
    assert.equal(header?.busy, false);
    assert.equal(reloads, 2);
    await act(() => render(null, root));
    client.dispose();
});

test('a grid keeps its pages while another list is updated, and pages never mix two lists', async (t) => {
    browser(t);
    const revisions: Partial<Record<Kind, number>> = { movie: 1, series: 1 };
    const pages: string[] = [];
    let hold: Promise<void> | undefined;
    const client = {
        revision: (kind: Kind) => revisions[kind] ?? 0,
        async catalog(kind: Kind, _category: string, page: number) {
            const revision = revisions[kind];
            pages.push(`${revision}:${page}`);
            await hold;
            return {
                items: Array.from({ length: 60 }, (_, i) => ({
                    id: `${kind}-${revision}-${page * 60 + i}`,
                    kind,
                    title: `Title ${page * 60 + i}`,
                    sourceId: 'source',
                    providerId: String(page * 60 + i),
                    raw: {},
                })),
                total: 600,
                page,
                categories: [],
            };
        },
    } as unknown as ProviderClient;
    const route: Parameters<typeof useCatalog>[0] = {
        view: 'series',
        kind: 'series',
        category: '',
        page: 0,
        query: '',
    };
    let grid: ReturnType<typeof useCatalog> | undefined;
    function Grid() {
        grid = useCatalog(
            route,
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
            for (let i = 0; i < 4; i++) await settle();
        });
    const ids = () => grid?.catalog.items.map((item) => item.id) ?? [];
    const root = document.createElement('div');
    await act(() => render(h(Grid, {}), root));
    await flush();
    grid?.loadMore();
    await flush();
    assert.equal(ids().length, 120);
    // Update now on Movies landed: the Series grid keeps its pages.
    revisions.movie = 2;
    grid?.reloadCatalog();
    await flush();
    assert.deepEqual(pages, ['1:0', '1:1']);
    assert.equal(ids().length, 120);
    // Its own list was replaced: loading more starts again at the first page.
    revisions.series = 2;
    grid?.loadMore();
    await flush();
    assert.equal(pages[pages.length - 1], '2:0');
    assert.equal(ids().length, 60);
    assert.ok(ids().every((id) => id.startsWith('series-2-')));
    // Replaced while a page loads: that page is dropped, not appended.
    let release!: () => void;
    hold = new Promise((resolve) => (release = resolve));
    grid?.loadMore();
    await flush();
    revisions.series = 3;
    hold = undefined;
    release();
    await flush();
    assert.deepEqual(pages.slice(-2), ['2:1', '3:0']);
    assert.ok(ids().every((id) => id.startsWith('series-3-')));
    // Update now for this grid's own list shows its first page in place.
    revisions.series = 4;
    grid?.reloadCatalog();
    await flush();
    assert.equal(pages[pages.length - 1], '4:0');
    assert.ok(ids().every((id) => id.startsWith('series-4-')));
    // Replaced again while that first page loads: the newer list is shown,
    // and later pages come from it too.
    hold = new Promise((resolve) => (release = resolve));
    revisions.series = 5;
    grid?.reloadCatalog();
    await flush();
    revisions.series = 6;
    hold = undefined;
    release();
    await flush();
    assert.deepEqual(pages.slice(-2), ['5:0', '6:0']);
    grid?.loadMore();
    await flush();
    assert.equal(pages[pages.length - 1], '6:1');
    assert.equal(ids().length, 120);
    assert.ok(ids().every((id) => id.startsWith('series-6-')));
    await act(() => render(null, root));
});
