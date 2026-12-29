import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { CategorySelectionSettings } from '@iptvnator/tv/feature';
import type { ProviderClient } from '@iptvnator/tv/util';
import { browser } from './dom';
import { settle } from './catalog-fixtures';
import { fixture } from './category-selection-settings-fixture';

test('expanded category chooser keeps remote focus on the new page and does not restore it over another control', async (t) => {
    browser(t);
    const { selection, saved } = fixture('shared');
    const client = {
        catalogCategories: async () =>
            Array.from({ length: 30 }, (_, index) => ({
                id: String(index + 1),
                name: `Synthetic category ${index + 1}`,
            })),
    } as unknown as ProviderClient;
    const root = document.createElement('div');
    document.body.append(root);
    const flush = () =>
        act(async () => {
            for (let i = 0; i < 4; i++) await settle();
        });
    const button = (id: string) =>
        root.querySelector<HTMLButtonElement>(`[data-focus="${id}"]`)!;
    try {
        await act(() =>
            render(
                h(CategorySelectionSettings, { selection, client, m3u: false }),
                root
            )
        );
        await act(() => button('category-selection:open').click());
        await flush();
        const next = button('categories:next');
        next.focus();
        await act(() => next.click());
        await flush();
        assert.equal(document.activeElement, button('category-selection:26'));
        const previous = button('categories:previous');
        previous.focus();
        await act(() => previous.click());
        await flush();
        assert.equal(document.activeElement, button('category-selection:1'));
        await act(() => button('category-selection:1').click());
        await flush();
        const search = root.querySelector<HTMLInputElement>(
            '[data-focus="categories:search"]'
        )!;
        search.focus();
        await act(() => button('categories:cancel').click());
        await flush();
        assert.equal(document.activeElement, search);
        assert.equal(saved.length, 0);
    } finally {
        await act(() => render(null, root));
        root.remove();
    }
});
