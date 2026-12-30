import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import {
    catalogueArtwork,
    ServerCatalogueLibrary,
} from '@iptvnator/tv/data-access';
import { identity, type Media } from '@iptvnator/tv/util';
import {
    createCatalogueArtworkCache,
    useCatalogueArtwork,
} from '@iptvnator/tv/feature';
import type { TvModel } from '@iptvnator/tv/feature';
import { fixture, library, source } from './server-catalog-fixture';
import { browser } from './dom';

const item = (id: string): Media => ({
    id: identity(source, 'movie', id),
    sourceId: source.id,
    kind: 'movie',
    providerId: id,
    title: 'Synthetic title',
    raw: {},
});

test('a failed poster deferred by another source stays eligible for the next exact lookup', async (t) => {
    fixture(t);
    const client = new ServerCatalogueLibrary(
        library.url,
        library.token,
        library.instanceId
    );
    t.mock.method(client, 'supportsWarmArtwork', async () => true);
    t.mock.method(client, 'supportsProviderMetadata', async () => true);
    const replacement = 'https://art.test/replacement.jpg';
    const exact = t.mock.method(client, 'providerMetadata', async () => ({
        info: { cover: replacement },
    }));
    const target = item('1');
    const attempted = new Set([
        identity({ ...source, id: 'other' }, 'movie', '1'),
    ]);
    let retrySoon = false;
    let poster: string | undefined;
    const read = (allowExact: boolean) =>
        catalogueArtwork(
            client,
            source,
            [target],
            new AbortController().signal,
            (posters, _checked, retry) => {
                poster = posters.get(target.id) ?? poster;
                retrySoon = !!retry;
            },
            allowExact,
            attempted,
            () => 'https://art.test/1.jpg'
        );
    await read(false);
    assert.equal(exact.mock.callCount(), 0);
    assert.equal(poster, undefined);
    assert.equal(retrySoon, true);
    await read(true);
    assert.equal(exact.mock.callCount(), 1);
    assert.equal(poster, replacement);
});

test('a repeated failed URL remains recoverable if capability discovery goes offline', async (t) => {
    fixture(t);
    browser(t).reconfigure({ url: 'https://tv.test/' });
    t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() });
    const client = ServerCatalogueLibrary.prototype;
    t.mock.method(client, 'supportsWarmArtwork', async () => true);
    let offline = true;
    t.mock.method(client, 'supportsProviderMetadata', async () => {
        if (offline) throw new Error('Offline');
        return true;
    });
    const replacement = 'https://art.test/replacement.jpg';
    const exact = t.mock.method(client, 'providerMetadata', async () => ({
        info: { cover: replacement },
    }));
    const root = document.createElement('div');
    const cache = createCatalogueArtworkCache();
    const owner = new AbortController();
    const target = { ...item('1'), poster: 'https://art.test/1.jpg' };
    const tv = {
        data: { library, sources: [source] },
        viewSignal: owner.signal,
        ownsView: () => !owner.signal.aborted,
        fullscreen: false,
    } as unknown as TvModel;
    let resolve!: ReturnType<typeof useCatalogueArtwork>;
    function View() {
        resolve = useCatalogueArtwork(tv, [target], cache);
        return null;
    }
    const settle = () =>
        act(() => new Promise<void>((done) => setImmediate(done)));
    try {
        await act(() => render(h(View, {}), root));
        await act(() => resolve.failed(target, target.poster));
        await settle();
        assert.ok(cache.failedUntil.has(source.id));
        assert.equal(exact.mock.callCount(), 0);
        assert.equal(cache.rejected.values().next().value?.pending, true);
        offline = false;
        t.mock.timers.tick(50_000);
        await settle();
        assert.equal(exact.mock.callCount(), 0);
        t.mock.timers.tick(10_000);
        await settle();
        assert.equal(exact.mock.callCount(), 1);
        assert.equal(resolve(target).poster, replacement);
        t.mock.timers.tick(60_000);
        await settle();
        assert.equal(exact.mock.callCount(), 1);
    } finally {
        await act(() => render(null, root));
    }
});

test('dead nonempty cover revalidates once in exact owner scope and does not accept the same dead URL', async (t) => {
    const { requests } = fixture(t);
    const original = globalThis.fetch;
    let mode: 'replacement' | 'same' = 'replacement';
    let exact = 0;
    let held = false;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    globalThis.fetch = async (input, init) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/instance')) {
            const response = await original(input, init);
            const body = await response.json();
            return Response.json({
                ...body,
                capabilities: [
                    ...body.capabilities,
                    'xtream-catalogue-warm-artwork-v1',
                    'xtream-linked-provider-meta-v1',
                ],
            });
        }
        if (url.pathname.endsWith('/catalog')) {
            const response = await original(input, init);
            const body = await response.json();
            return Response.json({
                ...body,
                items: body.items.map((row: Record<string, unknown>) => ({
                    ...row,
                    stream_icon: 'https://art.test/dead.jpg',
                })),
            });
        }
        if (url.pathname.endsWith('/provider-meta')) {
            exact++;
            assert.equal(
                new Headers(init?.headers).get('if-match'),
                '"generation-1"'
            );
            if (held) await gate;
            return Response.json({
                action: url.searchParams.get('action'),
                payload: {
                    info: {
                        plot: 'Exact cached description',
                        cover:
                            mode === 'replacement'
                                ? 'https://art.test/recovered.jpg'
                                : 'https://art.test/dead.jpg',
                    },
                },
            });
        }
        return original(input, init);
    };
    const dom = new JSDOM('<div id="root"></div>', { url: 'https://tv.test' });
    const previous = {
        document: globalThis.document,
        window: globalThis.window,
    };
    Object.assign(globalThis, {
        document: dom.window.document,
        window: dom.window,
    });
    const root = document.getElementById('root')!;
    const cache = createCatalogueArtworkCache();
    let owner = new AbortController();
    let current = { ...item('1'), poster: 'https://art.test/dead.jpg' };
    let resolve!: ReturnType<typeof useCatalogueArtwork>;
    function View() {
        const signal = owner.signal;
        resolve = useCatalogueArtwork(
            {
                data: { library, sources: [source] },
                viewSignal: signal,
                ownsView: () => !signal.aborted,
                fullscreen: false,
            } as unknown as TvModel,
            [current],
            cache
        );
        return null;
    }
    const show = () => act(() => render(h(View, {}), root));
    const unmount = () => act(() => render(null, root));
    const wait = async (predicate: () => boolean) => {
        for (let i = 0; i < 80 && !predicate(); i++)
            await act(() => new Promise<void>((done) => setTimeout(done, 5)));
        assert.ok(predicate());
    };
    try {
        await show();
        assert.equal(resolve(current).poster, current.poster);
        await act(() => resolve.failed(current, current.poster));
        await wait(
            () => resolve(current).poster === 'https://art.test/recovered.jpg'
        );
        assert.equal(exact, 1);
        await checkDescriptionCache(
            () => resolve.description(current),
            unmount,
            show
        );
        assert.equal(exact, 1);
        // A stale callback for the old URL cannot clear the verified replacement.
        await act(() => resolve.failed(current, current.poster));
        assert.equal(resolve(current).poster, 'https://art.test/recovered.jpg');
        // Same reference returned by list and detail is not repeatedly requested.
        owner.abort();
        owner = new AbortController();
        mode = 'same';
        current = { ...item('3'), poster: 'https://art.test/dead.jpg' };
        await show();
        await act(() => resolve.failed(current, current.poster));
        await wait(
            () => exact === 2 && !cache.rejected.values().next().value?.pending
        );
        assert.equal(resolve.displayPoster(current, current.poster), '');
        await unmount();
        await show();
        await act(() => resolve.failed(current, current.poster));
        await act(() => new Promise<void>((done) => setTimeout(done, 100)));
        assert.equal(exact, 2);
        // Late response after owner retirement cannot publish or mutate new cache.
        owner.abort();
        owner = new AbortController();
        mode = 'replacement';
        held = true;
        current = { ...item('4'), poster: 'https://art.test/dead.jpg' };
        await show();
        const oldResolve = resolve,
            oldItem = current;
        await act(() => resolve.failed(current, current.poster));
        await wait(() => exact === 3);
        owner.abort();
        owner = new AbortController();
        current = { ...item('5'), poster: 'https://art.test/other.jpg' };
        await show();
        release();
        await act(() => new Promise<void>((done) => setTimeout(done, 40)));
        oldResolve.failed(oldItem, oldItem.poster);
        assert.equal(resolve(current).poster, current.poster);
        assert.equal(cache.rejected.size, 0);
        assert.equal(cache.descriptions.size, 0);
        assertBoundedCatalogRequests(requests);
    } finally {
        release();
        await unmount();
        Object.assign(globalThis, previous);
        dom.window.close();
    }
});

async function checkDescriptionCache(
    read: () => string | undefined,
    unmount: () => Promise<void>,
    show: () => Promise<void>
) {
    assert.equal(read(), 'Exact cached description');
    await unmount();
    await show();
    assert.equal(read(), 'Exact cached description');
}

function assertBoundedCatalogRequests(requests: { url: URL }[]) {
    assert.ok(
        requests.filter((r) => r.url.pathname.endsWith('/catalog')).length <= 3
    );
}
