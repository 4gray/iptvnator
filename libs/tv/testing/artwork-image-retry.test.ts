import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { Poster } from '@iptvnator/tv/ui';
import { ARTWORK_RETRY_MS } from '@iptvnator/tv/ui/artwork-image';
import { browser } from './dom';
import type { Media } from '@iptvnator/tv/util';

test('a transient artwork load error retries once, and changed art never inherits hidden style', async (t) => {
    const dom = browser(t);
    const root = document.createElement('div');
    const media = {
        id: 'fixture',
        sourceId: 'source',
        kind: 'movie',
        providerId: '1',
        title: 'Fixture',
        raw: {},
    } as Media;
    const show = (src: string) =>
        act(() =>
            render(
                h(Poster, {
                    item: { ...media, poster: src },
                    open: () => undefined,
                }),
                root
            )
        );
    const event = (name: string) => new dom.window.Event(name);
    try {
        await show('https://art.test/first.jpg');
        const first = root.querySelector('img')!;
        await act(() => {
            first.dispatchEvent(event('error'));
        });
        assert.equal(first.style.display, 'none');
        await act(async () => {
            await new Promise((resolve) =>
                setTimeout(resolve, ARTWORK_RETRY_MS + 100)
            );
        });
        const retry = root.querySelector('img')!;
        assert.notEqual(retry, first);
        assert.equal(retry.getAttribute('src'), 'https://art.test/first.jpg');
        assert.equal(retry.style.display, '');
        await act(() => {
            retry.dispatchEvent(event('error'));
        });
        await act(async () => {
            await new Promise((resolve) =>
                setTimeout(resolve, ARTWORK_RETRY_MS + 100)
            );
        });
        assert.equal(
            root.querySelector('img'),
            retry,
            'no retry storm on persistent failure'
        );
        await show('https://art.test/replacement.jpg');
        const replacement = root.querySelector('img')!;
        assert.notEqual(replacement, retry);
        assert.equal(replacement.style.display, '');
        await act(() => {
            replacement.dispatchEvent(event('load'));
        });
        await show('https://art.test/replacement.jpg');
        assert.equal(
            root.querySelector('img'),
            replacement,
            'routine render retains loaded image'
        );
    } finally {
        await act(() => render(null, root));
    }
});
