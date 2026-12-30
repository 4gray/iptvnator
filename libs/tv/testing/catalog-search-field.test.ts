import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { TvSearchField, type TvModel } from '@iptvnator/tv/feature';

test('editing resets paging and clearing global Search also clears its hidden category', async () => {
    const dom = new JSDOM('<main></main>', { pretendToBeVisual: true });
    const previous = {
        window: globalThis.window,
        document: globalThis.document,
    };
    Object.assign(globalThis, {
        window: dom.window,
        document: dom.window.document,
    });
    const main = document.querySelector('main')!;
    try {
        for (const [view, kind, placeholder, focusKey] of [
            ['movies', 'movie', 'Search movies', 'catalog-search'],
            ['series', 'series', 'Search series', 'catalog-search'],
            ['live', 'live', 'Search channels', 'live-search'],
            ['search', 'movie', 'Search this source', 'catalog-search'],
        ]) {
            const route = {
                view,
                kind,
                query: 'initial',
                category: 'chosen',
                page: 4,
            };
            const changes: unknown[] = [];
            const tv = {
                route,
                setRoute: (next: unknown) => changes.push(next),
            } as unknown as TvModel;
            await act(() =>
                render(
                    h(TvSearchField, {
                        tv,
                        label:
                            view === 'live'
                                ? 'Search channels'
                                : 'Search this source',
                        placeholder,
                        focusKey,
                        className:
                            view === 'live'
                                ? 'channel-search'
                                : 'catalog-search',
                    }),
                    main
                )
            );
            const input = main.querySelector('input')!;
            assert.equal(input.placeholder, placeholder);
            assert.equal(input.dataset.focus, focusKey);
            assert.equal(input.type, 'search');
            assert.equal(input.maxLength, 200);
            assert.equal(input.value, 'initial');
            input.focus();
            assert.equal(document.activeElement, input);
            input.value = 'title';
            input.dispatchEvent(
                new dom.window.Event('input', { bubbles: true })
            );
            assert.deepEqual(changes, [{ ...route, query: 'title', page: 0 }]);
            for (const query of ['', '   ']) {
                input.value = query;
                input.dispatchEvent(
                    new dom.window.Event('input', { bubbles: true })
                );
                assert.deepEqual(changes.at(-1), {
                    ...route,
                    category: view === 'search' ? '' : 'chosen',
                    query,
                    page: 0,
                });
            }
            assert.equal(
                main.querySelector('svg')?.getAttribute('aria-hidden'),
                'true'
            );
        }
    } finally {
        await act(() => render(null, main));
        dom.window.close();
        Object.assign(globalThis, previous);
    }
});
