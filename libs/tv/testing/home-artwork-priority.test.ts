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
            { item, history: [] } as unknown as HomeFeature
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
        favoriteItems: () => [],
        route: { view: 'home' },
        ready: 0,
        busy: true,
        fullscreen: false,
        viewSignal: owner.signal,
        ownsView: () => !owner.signal.aborted,
    } as unknown as TvModel;
    const feature = {
        history: [progress],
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
        owner.abort();
        assert.equal(resolve(item), undefined);
    } finally {
        await act(() => render(null, root));
    }
});
