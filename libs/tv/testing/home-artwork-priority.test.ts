import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { browser } from './dom';
import { fixture, library, source } from './server-catalog-fixture';
import { identity, type Media } from '@iptvnator/tv/util';
import { Hero } from '@iptvnator/tv/ui';
import {
    useArtworkPresentation,
    useHomeArtwork,
} from '@iptvnator/tv/feature/use-home-artwork';
import { createCatalogueArtworkCache } from '@iptvnator/tv/feature';
import type { TvModel } from '@iptvnator/tv/feature';
import type { HomeFeature } from '@iptvnator/tv/feature/use-home-feature';

test('Home and detail keep a rejected poster suppressed when the catalogue repeats its URL', async (t) => {
    browser(t);
    const { requests } = fixture(t);
    const poster = 'https://art.test/1.jpg';
    const item: Media = {
        id: identity(source, 'movie', '1'),
        sourceId: source.id,
        kind: 'movie',
        providerId: '1',
        title: 'Synthetic title',
        poster,
        raw: {},
    };
    const root = document.createElement('div');
    const owner = new AbortController();
    const data = {
        library,
        sources: [source],
        history: [],
        tmdb: { enabled: false, language: 'en', apiKey: '' },
    };
    let view!: ReturnType<typeof useArtworkPresentation>;
    let opened: Media | undefined;
    function View({ detail }: { detail: boolean }) {
        view = useArtworkPresentation(
            {
                data,
                home: [item],
                favoriteItems: () => [],
                route: { view: detail ? 'detail' : 'home', item },
                ready: 1,
                viewSignal: owner.signal,
                ownsView: () => !owner.signal.aborted,
            } as unknown as TvModel,
            {
                item,
                history: [],
                resumeWindow: { start: 0, end: 0 },
            } as unknown as HomeFeature
        );
        const open = (value: Media) => (opened = value);
        return h(Hero, {
            item: view.metadata.item,
            description: view.display.featuredDescription,
            open,
            play: open,
        });
    }
    try {
        await act(() => render(h(View, { detail: false }), root));
        assert.equal(view.featured?.poster, poster);
        await act(() => view.homeArtwork.failed(item, poster));
        await act(() => new Promise<void>((done) => setImmediate(done)));
        assert.ok(requests.some((r) => r.url.pathname.endsWith('/catalog')));
        assert.equal(view.homeArtwork(item), '');
        assert.equal(view.featured?.poster, '');
        const text = 'Synthetic plot from the artwork lookup';
        const key = JSON.stringify([
            item.sourceId,
            item.kind,
            item.providerId,
            item.id,
        ]);
        view.artworkCache.descriptions.set(key, {
            text,
            until: Date.now() + 60000,
        });
        await act(() => render(h(View, { detail: false }), root));
        assert.equal(root.querySelector('.hero-copy p')?.textContent, text);
        root.querySelector('button')!.click();
        assert.equal(opened?.id, item.id);
        assert.equal(opened?.description, undefined);
        await act(() => render(h(View, { detail: true }), root));
        assert.equal(view.display.detailPoster, '');
        assert.equal(view.display.featuredDescription, text);
        assert.equal(view.display.selected?.description, undefined);
        assert.equal(item.description, undefined);
        assert.equal(item.poster, poster);
    } finally {
        await act(() => render(null, root));
    }
});

test('Home continue watching exact saved artwork starts while provider catalogue is busy/unready', async (t) => {
    browser(t);
    const { requests } = fixture(t);
    const item: Media = {
        id: identity(source, 'movie', '1'),
        sourceId: source.id,
        kind: 'movie',
        providerId: '1',
        title: 'Fixture title',
        raw: {},
    };
    const progress = { item, seconds: 10, duration: 100, updated: 1 };
    const favorite: Media = {
        ...item,
        id: identity(source, 'movie', '3'),
        providerId: '3',
        title: 'Other rail',
    };
    const data = {
        library,
        sources: [source],
        history: [progress],
        activeId: source.id,
    };
    const cache = createCatalogueArtworkCache();
    const owner = new AbortController();
    const root = document.createElement('div');
    const tv = {
        data,
        home: [],
        favoriteItems: () => [favorite],
        backgroundReady: false,
        route: { view: 'home' },
        ready: 0,
        busy: true,
        fullscreen: false,
        viewSignal: owner.signal,
        ownsView: () => !owner.signal.aborted,
    } as unknown as TvModel;
    const feature = {
        history: [progress],
        resumeWindow: { start: 0, end: 1 },
        item,
        progress,
        select: () => undefined,
    } as unknown as HomeFeature;
    let resolve!: ReturnType<typeof useHomeArtwork>;
    function View() {
        resolve = useHomeArtwork(tv, feature, cache);
        return null;
    }
    try {
        await act(() => render(h(View, {}), root));
        for (let i = 0; i < 50 && !resolve(item); i++)
            await act(() => new Promise<void>((done) => setTimeout(done, 5)));
        assert.equal(resolve(item), 'https://art.test/1.jpg');
        assert.equal(
            requests.filter((r) => r.url.pathname.endsWith('/catalog')).length,
            1
        );
        assert.equal(resolve(favorite), undefined);
        const ids = () =>
            requests
                .filter((r) => r.url.pathname.endsWith('/catalog'))
                .flatMap((r) =>
                    JSON.parse(r.url.searchParams.get('ids') || '[]')
                );
        assert.deepEqual(ids(), ['1']);
        tv.backgroundReady = true;
        await act(() => render(h(View, {}), root));
        for (let i = 0; i < 50 && !resolve(favorite); i++)
            await act(() => new Promise<void>((done) => setTimeout(done, 5)));
        assert.equal(resolve(favorite), 'https://art.test/3.jpg');
        assert.deepEqual(ids().sort(), ['1', '3']);
        owner.abort();
        assert.equal(resolve(item), undefined);
    } finally {
        await act(() => render(null, root));
    }
});

test('Continue Watching artwork requests only current viewport candidates, even with a large compact history', async (t) => {
    browser(t);
    const { requests } = fixture(t);
    const history = Array.from({ length: 120 }, (_, index) => ({
        item: {
            id: identity(source, 'movie', String(index + 1)),
            sourceId: source.id,
            kind: 'movie' as const,
            providerId: String(index + 1),
            title: 'Synthetic resume ' + index,
            raw: {},
        },
        seconds: 10,
        duration: 100,
        updated: index,
    }));
    const cache = createCatalogueArtworkCache();
    const owner = new AbortController();
    const root = document.createElement('div');
    const tv = {
        data: { library, sources: [source], history, activeId: source.id },
        home: [],
        favoriteItems: () => [],
        route: { view: 'home' },
        ready: 0,
        fullscreen: false,
        viewSignal: owner.signal,
        ownsView: () => !owner.signal.aborted,
    } as unknown as TvModel;
    let resolve!: ReturnType<typeof useHomeArtwork>;
    function View({ start, end }: { start: number; end: number }) {
        resolve = useHomeArtwork(
            tv,
            {
                history,
                resumeWindow: { start, end },
                item: history[start].item,
            } as unknown as HomeFeature,
            cache
        );
        return null;
    }
    const ids = () =>
        requests
            .filter((r) => r.url.pathname.endsWith('/catalog'))
            .reduce<string[]>(
                (all, r) =>
                    all.concat(
                        JSON.parse(r.url.searchParams.get('ids') || '[]')
                    ),
                []
            );
    try {
        await act(() => render(h(View, { start: 0, end: 6 }), root));
        for (let i = 0; i < 50 && !resolve(history[5].item); i++)
            await act(() => new Promise<void>((done) => setTimeout(done, 5)));
        assert.deepEqual(ids(), ['1', '2', '3', '4', '5', '6']);
        assert.equal(resolve(history[99].item), undefined);
        await act(() => render(h(View, { start: 29, end: 36 }), root));
        for (let i = 0; i < 50 && !resolve(history[35].item); i++)
            await act(() => new Promise<void>((done) => setTimeout(done, 5)));
        assert.deepEqual(ids().slice(6), [
            '30',
            '31',
            '32',
            '33',
            '34',
            '35',
            '36',
        ]);
        assert.equal(resolve(history[99].item), undefined);
        owner.abort();
        assert.equal(resolve(history[35].item), undefined);
    } finally {
        await act(() => render(null, root));
    }
});

test('first compact episode preview window resolves verified parent series artwork before provider lists arrive', async (t) => {
    browser(t);
    const { requests } = fixture(t);
    const { activityResumePreviews, createActivityReadConsent } =
        await import('@iptvnator/tv/data-access');
    const { initialData } = await import('@iptvnator/tv/util');
    const initial = {
        ...initialData(),
        library,
        sources: [source],
        activeId: source.id,
    };
    const data = {
        ...initial,
        activityReadConsent: createActivityReadConsent(initial),
    };
    const entries: import('@iptvnator/tv/data-access').ActivityEntry[] =
        Array.from({ length: 30 }, (_, index) => ({
            address: {
                instanceId: library.instanceId,
                scope: 'shared',
                sourceId: source.libraryId,
                sourceIncarnation: 'incarnation',
                content: {
                    provider: 'xtream',
                    kind: 'episode',
                    seriesId: String(index + 101),
                    id: String(index + 201),
                },
            },
            state: {
                revision: 1,
                generation: 1,
                owner: null,
                watched: false,
                watchedOrigin: null,
                resume: { positionSeconds: 42 },
                updatedAt: new Date(
                    Date.UTC(2026, 0, 30 - index)
                ).toISOString(),
            },
        }));
    const previews = activityResumePreviews(data, {
        started: data,
        sources: [{ source, entries }],
    });
    assert.equal(previews.length, 30);
    assert.equal(previews[0].item.parentSeries, undefined);
    const forged = {
        ...previews[0],
        item: {
            ...previews[0].item,
            parentId: identity(source, 'series', '999'),
        },
    };
    const history = [forged, ...previews.slice(1)];
    const owner = new AbortController();
    const cache = createCatalogueArtworkCache();
    const root = document.createElement('div');
    let resolve!: ReturnType<typeof useHomeArtwork>;
    function View() {
        resolve = useHomeArtwork(
            {
                data,
                home: [],
                favoriteItems: () => [],
                route: { view: 'home' },
                ready: 0,
                fullscreen: false,
                viewSignal: owner.signal,
                ownsView: () => !owner.signal.aborted,
            } as unknown as TvModel,
            {
                history,
                resumeWindow: { start: 0, end: 0 },
                item: undefined,
            } as unknown as HomeFeature,
            cache
        );
        return null;
    }
    try {
        await act(() => render(h(View, {}), root));
        for (let i = 0; i < 50 && !resolve(history[11].item); i++)
            await act(() => new Promise<void>((done) => setTimeout(done, 5)));
        const lookups = requests.filter((r) =>
            r.url.pathname.endsWith('/catalog')
        );
        assert.equal(lookups.length, 1);
        assert.equal(lookups[0].url.searchParams.get('kind'), 'series');
        assert.deepEqual(
            JSON.parse(lookups[0].url.searchParams.get('ids')!),
            Array.from({ length: 11 }, (_, i) => String(i + 102))
        );
        assert.equal(resolve(history[11].item), 'https://art.test/112.jpg');
        assert.equal(resolve(history[0].item), undefined);
        assert.equal(resolve(history[12].item), undefined);
        assert.equal(history[11].item.parentSeries, undefined);
        owner.abort();
        assert.equal(resolve(history[11].item), undefined);
    } finally {
        await act(() => render(null, root));
    }
});

test('visible first-page artwork waits for its existing pending exact lookup, then displays map without duplicate catalogue requests', async (t) => {
    browser(t);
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
    function View({ pending }: { pending: boolean }) {
        const tv = {
            data: {
                library,
                sources: [source],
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
