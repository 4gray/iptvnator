import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { identity, type Media } from '@iptvnator/tv/util';
import {
    createCatalogueArtworkCache,
    useCatalogueArtwork,
} from '@iptvnator/tv/feature';
import type { TvModel } from '@iptvnator/tv/feature';
import { fixture, library, source } from './server-catalog-fixture';

const item = (id: string): Media => ({
    id: identity(source, 'movie', id),
    sourceId: source.id,
    kind: 'movie',
    providerId: id,
    title: 'Synthetic title',
    raw: {},
});

test('app-owned artwork retains verified hits and misses across views, but not across owners or source credentials', async (t) => {
    const { requests } = fixture(t);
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
    const hit = item('1'),
        miss = item('2');
    let owner = new AbortController();
    let data = { library, sources: [source] };
    let resolve!: ReturnType<typeof useCatalogueArtwork>;
    const queries = () =>
        requests.filter((r) => r.url.pathname.endsWith('/catalog'));
    function View({ items }: { items: Media[] }) {
        const current = owner.signal;
        resolve = useCatalogueArtwork(
            {
                data,
                viewSignal: current,
                ownsView: () => !current.aborted,
                fullscreen: false,
            } as unknown as TvModel,
            items,
            cache
        );
        return null;
    }
    const show = (items: Media[]) =>
        act(() => render(h(View, { items }), root));
    const unmount = () => act(() => render(null, root));
    try {
        await show([hit, miss, hit]);
        for (let i = 0; i < 50 && !resolve(hit).poster; i++)
            await act(() => new Promise<void>((done) => setTimeout(done, 5)));
        assert.equal(resolve(hit).poster, 'https://art.test/1.jpg');
        assert.equal(resolve(miss).poster, undefined);
        assert.equal(queries().length, 1);
        assert.deepEqual(
            JSON.parse(queries()[0].url.searchParams.get('ids')!),
            ['1', '2']
        );
        // Routine source and category refresh replaces the data object but not its
        // verified account identity. Keep the mounted decoded artwork resolved.
        data = {
            library: { ...library, lastSync: 41 },
            sources: [{ ...source }],
        };
        await show([hit, miss]);
        assert.equal(resolve(hit).poster, 'https://art.test/1.jpg');
        assert.equal(queries().length, 1);
        const oldResolver = resolve;
        await unmount();
        data = { ...data, library: { ...library, lastSync: 42 } };
        await show([hit, miss]);
        assert.equal(resolve(hit).poster, 'https://art.test/1.jpg');
        assert.equal(resolve(miss).poster, undefined);
        assert.equal(queries().length, 1);
        // A details response must not overwrite the already verified cover.
        await show([{ ...hit, poster: 'https://art.test/other.jpg' }]);
        assert.equal(resolve(hit).poster, 'https://art.test/1.jpg');
        // No cached artwork can cross an owner signal, even with the same server/account.
        owner.abort();
        assert.equal(oldResolver(hit).poster, undefined);
        owner = new AbortController();
        await show([]);
        assert.equal(resolve(hit).poster, undefined);
        await show([{ ...hit, poster: 'https://art.test/another.jpg' }]);
        assert.equal(resolve(hit).poster, 'https://art.test/another.jpg');
        data = {
            ...data,
            sources: [{ ...source, password: 'different-account' }],
        };
        await show([]);
        assert.equal(resolve(hit).poster, undefined);
        await show([{ ...hit, poster: 'https://art.test/cover?token=secret' }]);
        assert.equal(resolve(hit).poster, undefined);
        const many = Array.from({ length: 520 }, (_, i) => ({
            ...item(`bounded-${i}`),
            poster: `https://art.test/bounded-${i}.jpg`,
        }));
        await show(many);
        assert.equal(cache.entries.size, 512);
        assert.equal(resolve(item('bounded-0')).poster, undefined);
        assert.equal(
            resolve(item('bounded-519')).poster,
            'https://art.test/bounded-519.jpg'
        );
        assert.equal(queries().length, 1);
    } finally {
        await unmount();
        Object.assign(globalThis, previous);
        dom.window.close();
    }
});
test('transport errors back off across route mounts without discarding known artwork', async (t) => {
    fixture(t);
    const original = globalThis.fetch;
    let errors = 0;
    globalThis.fetch = async (input, init) => {
        if (new URL(String(input)).pathname.endsWith('/catalog')) {
            errors++;
            throw new Error('fixture transport failed');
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
    const owner = new AbortController();
    const retained = { ...item('1'), poster: 'https://art.test/retained.jpg' };
    const missing = item('99');
    let resolve!: ReturnType<typeof useCatalogueArtwork>;
    function View() {
        resolve = useCatalogueArtwork(
            {
                data: { library, sources: [source] },
                viewSignal: owner.signal,
                ownsView: () => !owner.signal.aborted,
                fullscreen: false,
            } as unknown as TvModel,
            [retained, missing],
            cache
        );
        return null;
    }
    const show = () => act(() => render(h(View, {}), root));
    const unmount = () => act(() => render(null, root));
    try {
        await show();
        for (let i = 0; i < 50 && !cache.failedUntil.has(source.id); i++)
            await act(() => new Promise<void>((done) => setTimeout(done, 5)));
        assert.ok(cache.failedUntil.has(source.id));
        const count = errors;
        assert.ok(count > 0);
        assert.equal(resolve(retained).poster, retained.poster);
        assert.equal(resolve(missing).poster, undefined);
        await unmount();
        await show();
        await act(() => new Promise<void>((done) => setTimeout(done, 50)));
        assert.equal(
            errors,
            count,
            'route changes respect same scoped transport backoff'
        );
        assert.equal(resolve(retained).poster, retained.poster);
    } finally {
        await unmount();
        Object.assign(globalThis, previous);
        dom.window.close();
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
