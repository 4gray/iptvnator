import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { browser } from './dom';
import { fixture, library, source } from './server-catalog-fixture';
import {
    identity,
    tvStorageKey,
    type Media,
    type Source,
} from '@iptvnator/tv/util';
import { useHomeArtwork } from '@iptvnator/tv/feature/use-home-artwork';
import { createCatalogueArtworkCache } from '@iptvnator/tv/feature';
import type { TvModel } from '@iptvnator/tv/feature';
import type { HomeFeature } from '@iptvnator/tv/feature/use-home-feature';

test('visible first-page artwork waits for its existing pending exact lookup, then displays map without duplicate catalogue requests', async (t) => {
    const dom = browser(t);
    let disabled = false;
    const key = tvStorageKey('iptvnator.tv.disableCatalogueArtwork');
    Object.defineProperty(dom.window, 'localStorage', {
        configurable: true,
        value: {
            getItem: (name: string) => (name === key && disabled ? '1' : null),
        },
    });
    const { requests } = fixture(t);
    const item: Media = {
        id: identity(source, 'movie', '1'),
        sourceId: source.id,
        providerId: '1',
        kind: 'movie',
        title: 'Fixture',
        raw: {},
    };
    const progress = { item, seconds: 10, duration: 100, updated: 1 };
    const owner = new AbortController();
    const root = document.createElement('div');
    const cache = createCatalogueArtworkCache();
    let resolve!: ReturnType<typeof useHomeArtwork>;
    let current: Source = source;
    function View({ pending }: { pending: boolean }) {
        const tv = {
            data: {
                library,
                sources: [current],
                history: [progress],
                activeId: source.id,
            },
            home: [],
            favoriteItems: () => [],
            route: { view: 'home' },
            ready: 0,
            fullscreen: false,
            viewSignal: owner.signal,
            ownsView: () => !owner.signal.aborted,
            activitySync: {
                prefetchedArtworkPending: new Set(pending ? [item.id] : []),
                prefetchedArtwork: new Map(
                    pending ? [] : [[item.id, 'https://art.test/1.jpg']]
                ),
            },
        } as unknown as TvModel;
        resolve = useHomeArtwork(
            tv,
            {
                history: [progress],
                resumeWindow: { start: 0, end: 1 },
                item,
            } as unknown as HomeFeature,
            cache
        );
        return null;
    }
    await act(() => render(h(View, { pending: true }), root));
    assert.equal(resolve(item), undefined);
    assert.equal(
        requests.filter((r) => r.url.pathname.endsWith('/catalog')).length,
        0
    );
    await act(() => render(h(View, { pending: false }), root));
    assert.equal(resolve(item), 'https://art.test/1.jpg');
    current = { ...source, searchBrowsing: 'tv' };
    await act(() => render(h(View, { pending: false }), root));
    assert.equal(resolve(item), undefined);
    current = source;
    disabled = true;
    await act(() => render(h(View, { pending: false }), root));
    assert.equal(resolve(item), undefined);
    assert.equal(
        requests.filter((r) => r.url.pathname.endsWith('/catalog')).length,
        0
    );
    await act(() => render(null, root));
});

test('ordinary selected preview keeps first-row priority through its exact artwork request', async (t) => {
    browser(t);
    fixture(t);
    const fetchFixture = globalThis.fetch;
    let release!: () => void;
    const held = new Promise<void>((done) => (release = done));
    globalThis.fetch = async (input, init) => {
        if (new URL(String(input)).pathname.endsWith('/catalog')) await held;
        return fetchFixture(input, init);
    };
    const item: Media = {
        id: identity(source, 'movie', '1'),
        sourceId: source.id,
        providerId: '1',
        kind: 'movie',
        title: 'Fixture',
        raw: {},
    };
    const progress = { item, seconds: 10, duration: 100, updated: 1 };
    const missing = {
        ...item,
        id: identity(source, 'movie', '2'),
        providerId: '2',
    };
    const history = [progress, { ...progress, item: missing }];
    const owner = new AbortController();
    const root = document.createElement('div');
    const cache = createCatalogueArtworkCache();
    const snapshot = {};
    const settled: unknown[] = [];
    let resolve!: ReturnType<typeof useHomeArtwork>;
    function View() {
        resolve = useHomeArtwork(
            {
                data: {
                    library,
                    sources: [source],
                    history,
                    activeId: source.id,
                },
                home: [],
                favoriteItems: () => [],
                route: { view: 'home' },
                backgroundReady: false,
                ready: 0,
                fullscreen: false,
                viewSignal: owner.signal,
                ownsView: () => !owner.signal.aborted,
                activitySync: {
                    artworkGateSnapshot: snapshot,
                    settleInitialResumeArtwork: (value: unknown) =>
                        settled.push(value),
                },
            } as unknown as TvModel,
            {
                history,
                resumeWindow: { start: 0, end: 2 },
                item,
            } as unknown as HomeFeature,
            cache
        );
        return null;
    }
    try {
        await act(() => render(h(View, {}), root));
        assert.equal(resolve(item), undefined);
        assert.equal(settled.length, 0);
        release();
        for (let i = 0; i < 50 && !resolve(item); i++)
            await act(() => new Promise<void>((done) => setTimeout(done, 5)));
        assert.equal(resolve(item), 'https://art.test/1.jpg');
        assert.equal(resolve(missing), undefined);
        assert.ok(settled.includes(snapshot));
    } finally {
        release();
        await act(() => render(null, root));
    }
});
