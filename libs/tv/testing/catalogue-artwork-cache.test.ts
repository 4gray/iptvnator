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

test('catalogue artwork kill switch preserves incoming posters and stops requests, retries and late results', async (t) => {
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
    const root = document.getElementById('root');
    assert.ok(root);
    const cache = createCatalogueArtworkCache();
    const target = item('1');
    const withPoster = {
        ...item('other'),
        poster: 'https://art.test/original.jpg',
    };
    const owner = new AbortController();
    const key = 'iptvnator.tv.disableCatalogueArtwork';
    let resolve!: ReturnType<typeof useCatalogueArtwork>;
    const fetchFixture = globalThis.fetch;
    let release!: () => void;
    let entered = false;
    const held = new Promise<void>((done) => {
        release = done;
    });
    globalThis.fetch = async (input, init) => {
        const response = await fetchFixture(input, init);
        if (new URL(String(input)).pathname.endsWith('/catalog')) {
            entered = true;
            await held;
        }
        return response;
    };
    function View() {
        resolve = useCatalogueArtwork(
            {
                data: { library, sources: [source] },
                viewSignal: owner.signal,
                ownsView: () => !owner.signal.aborted,
                fullscreen: false,
            } as unknown as TvModel,
            [target, withPoster],
            cache
        );
        return null;
    }
    const show = () => act(() => render(h(View, {}), root));
    t.mock.timers.enable({ apis: ['setInterval'] });
    try {
        window.localStorage.setItem(key, '1');
        await show();
        t.mock.timers.tick(30000);
        await act(() => Promise.resolve());
        assert.equal(requests.length, 0);
        assert.equal(cache.entries.size, 0);
        assert.equal(resolve(target), target);
        assert.equal(resolve(withPoster), withPoster);
        window.localStorage.removeItem(key);
        await show();
        for (let i = 0; i < 100 && !entered; i++)
            await act(() => new Promise<void>((done) => setTimeout(done, 5)));
        assert.equal(entered, true);
        const count = requests.length;
        // Even without a render, a switch set while a lookup is outstanding
        // cannot publish that result or schedule another provider request.
        window.localStorage.setItem(key, '1');
        release();
        await act(() => new Promise<void>((done) => setTimeout(done, 10)));
        t.mock.timers.tick(30000);
        await act(() => Promise.resolve());
        assert.equal(requests.length, count);
        assert.equal(resolve(target), target);
        await show();
        assert.equal(cache.entries.size, 0);
        assert.equal(resolve(withPoster), withPoster);
    } finally {
        release();
        await act(() => render(null, root));
        t.mock.timers.reset();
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
