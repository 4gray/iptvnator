import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { browser } from './dom';
import { fixture, library, source } from './server-catalog-fixture';
import { identity, type Media } from '@iptvnator/tv/util';
import { useHomeArtwork } from '@iptvnator/tv/feature/use-home-artwork';
import { createCatalogueArtworkCache } from '@iptvnator/tv/feature';
import type { TvModel } from '@iptvnator/tv/feature';
import type { HomeFeature } from '@iptvnator/tv/feature/use-home-feature';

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
