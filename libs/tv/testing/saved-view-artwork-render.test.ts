import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { identity, type Media } from '@iptvnator/tv/util';
import { History } from '../feature/src/history';
import { Favorites } from '../feature/src/favorites';
import { createCatalogueArtworkCache } from '../feature/src/use-catalogue-artwork';
import type { TvModel } from '../feature/src/use-tv';
import { fixture, library, source } from './server-catalog-fixture';

for (const screen of ['History', 'Favorites'] as const) {
    test(
        screen +
            ' renders rows before delayed artwork and preserves image node across routine refresh',
        async (t) => {
            const { requests } = fixture(t);
            const dom = new JSDOM('<main><div id="root"></div></main>', {
                url: 'https://tv.test',
                pretendToBeVisual: true,
            });
            const props = [
                'document',
                'window',
                'innerWidth',
                'requestAnimationFrame',
                'cancelAnimationFrame',
            ] as const;
            const previous = Object.fromEntries(
                props.map((key) => [key, globalThis[key]])
            );
            Object.assign(globalThis, {
                window: dom.window,
                document: dom.window.document,
                innerWidth: 1920,
                requestAnimationFrame: () => 0,
                cancelAnimationFrame: () => undefined,
            });
            const rowRoot = document.getElementById('root')!;
            const cache = createCatalogueArtworkCache(),
                owner = new AbortController();
            const rows: Media[] = Array.from({ length: 42 }, (_, i) => ({
                id: identity(source, 'movie', String(i + 1)),
                sourceId: source.id,
                providerId: String(i + 1),
                kind: 'movie',
                title: 'Fixture ' + (i + 1),
                raw: {},
            }));
            const progress = rows.map((item) => ({
                item,
                seconds: 10,
                duration: 60,
                updated: Date.now(),
            }));
            const data = {
                library,
                sources: [source],
                history: [],
                positions: {},
                favoriteScope: 'all',
                activeId: source.id,
            };
            const fetch = globalThis.fetch;
            let delay = true;
            let entered = false;
            let release!: () => void;
            const gate = new Promise<void>((resolve) => (release = resolve));
            globalThis.fetch = async (input, init) => {
                const result = await fetch(input, init);
                if (
                    new URL(String(input)).pathname.endsWith('/catalog') &&
                    delay
                ) {
                    entered = true;
                    await gate;
                }
                return result;
            };
            const actions = { open: () => {}, play: () => {}, leave: () => {} };
            const buildTv = (sync: number) =>
                ({
                    data: {
                        ...data,
                        library: { ...library, lastSync: sync },
                        sources: [{ ...source }],
                    },
                    favoriteItems: () => rows,
                    favoritesSync: { busy: false },
                    historySync: {
                        entries: progress,
                        busy: false,
                        enabled: true,
                        mode: 'server',
                    },
                    route: {
                        view: screen.toLowerCase(),
                        kind: 'movie',
                        page: 0,
                    },
                    home: [],
                    fullscreen: false,
                    ownsView: () => !owner.signal.aborted,
                    viewSignal: owner.signal,
                }) as unknown as TvModel;
            const Component = screen === 'History' ? History : Favorites;
            const show = (sync: number) =>
                act(() =>
                    render(
                        h(Component, {
                            tv: buildTv(sync),
                            artworkCache: cache,
                            actions,
                        }),
                        rowRoot
                    )
                );
            try {
                const started = performance.now();
                await show(0);
                const firstRowMs = performance.now() - started;
                const card =
                    screen === 'History' ? '.resume-card' : '.poster-card';
                assert.ok(
                    rowRoot
                        .querySelector(card + ' strong')
                        ?.textContent?.startsWith('Fixture')
                );
                assert.equal(rowRoot.querySelector(card + ' img'), null);
                for (let i = 0; i < 30 && !entered; i++)
                    await act(
                        () => new Promise((resolve) => setTimeout(resolve, 5))
                    );
                assert.ok(entered, 'artwork lookup is independently pending');
                await act(async () => {
                    await new Promise((resolve) => setTimeout(resolve, 120));
                    delay = false;
                    release();
                });
                for (
                    let i = 0;
                    i < 30 && !rowRoot.querySelector(card + ' img');
                    i++
                )
                    await act(
                        () => new Promise((resolve) => setTimeout(resolve, 5))
                    );
                const firstArtMs = performance.now() - started;
                const image = rowRoot.querySelector(card + ' img');
                assert.ok(image);
                assert.equal(
                    image.getAttribute('src'),
                    'https://art.test/1.jpg'
                );
                const calls = requests.filter((row) =>
                    row.url.pathname.endsWith('/catalog')
                ).length;
                await show(1);
                assert.equal(
                    rowRoot.querySelector(card + ' img'),
                    image,
                    'unchanged source sync does not replace the image element'
                );
                assert.equal(
                    image.getAttribute('src'),
                    'https://art.test/1.jpg'
                );
                assert.equal(
                    requests.filter((row) =>
                        row.url.pathname.endsWith('/catalog')
                    ).length,
                    calls
                );
                console.info(screen + ' 42-row DOM, 120ms held art:', {
                    firstRowMs,
                    firstArtMs,
                    lookups: calls,
                });
            } finally {
                release();
                owner.abort();
                await act(() => render(null, rowRoot));
                Object.assign(globalThis, previous);
                dom.window.close();
            }
        }
    );
}
