import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import {
    CategoryPicker,
    useLiveBrowse,
    type TvModel,
} from '@iptvnator/tv/feature';
import type { ProviderClient } from '@iptvnator/tv/util';
import { browser } from './dom';
import { settle } from './catalog-fixtures';

import { fixture, type Selection } from './category-selection-settings-fixture';

test('browse dropdown exposes Manage categories, unfiltered exact rows and explicit save without selecting a browse category', async (t) => {
    browser(t);
    const oldRaf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = (callback) =>
        setTimeout(() => callback(0), 0) as unknown as number;
    t.after(() => {
        globalThis.requestAnimationFrame = oldRaf;
    });
    const { selection: base, saved } = fixture('shared');
    const selection = {
        ...base,
        snapshots: {
            movie: {
                ...base.snapshots.live,
                address: { ...base.snapshots.live.address, section: 'movie' },
                baseline: {
                    revision: 1,
                    defaultEnabled: false,
                    choices: [{ categoryId: '007', enabled: true }],
                },
            },
        },
        sectionOf: () => 'movie',
    } satisfies Selection;
    let reloads = 0;
    selection.reload = () => {
        reloads++;
    };
    const client = {
        catalogCategories: async (kind: string) => {
            assert.equal(kind, 'movie');
            return [
                { id: '007', name: 'French' },
                { id: '7', name: 'English' },
                { id: ' 7 ', name: 'Exact whitespace' },
            ];
        },
    } as unknown as ProviderClient;
    const choices: string[] = [];
    const root = document.createElement('div');
    document.body.append(root);
    const flush = () =>
        act(async () => {
            for (let i = 0; i < 4; i++) await settle();
        });
    const click = async (q: string) => {
        const b = document.querySelector<HTMLButtonElement>(q);
        assert.ok(b, q);
        await act(() => b.click());
        await flush();
    };
    const props = {
        selection,
        client,
        m3u: false,
        kind: 'movie' as const,
        browse: {
            current: '007',
            categories: [{ id: '007', name: 'French' }],
            choose: (id: string) => choices.push(id),
        },
    };
    const paint = () => act(() => render(h(CategoryPicker, props), root));
    await paint();
    await click('[role="combobox"]');
    assert.equal(
        document.querySelector('[role="option"][data-value="7"]'),
        null
    );
    await click('[data-focus="tv-select-secondary-action"]');
    assert.equal(reloads, 1);
    assert.equal(
        document.querySelector(
            '[role="dialog"][aria-label="Manage categories"]'
        ) !== null,
        true
    );
    const checked = (id: string) =>
        document
            .querySelector('[data-focus="category-selection:' + id + '"]')
            ?.getAttribute('aria-pressed');
    assert.equal(checked('007'), 'true');
    assert.equal(checked('7'), 'false');
    assert.equal(checked(' 7 '), 'false');
    assert.deepEqual(choices, []);
    await click('[data-focus="category-selection:007"]');
    await click('[data-focus="category-selection:7"]');
    assert.equal(saved.length, 0);
    const save = Array.from(document.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Save selections (2)'
    )!;
    assert.ok(save);
    selection.refreshing = true;
    await paint();
    assert.equal(save.disabled, true);
    selection.refreshing = false;
    await paint();
    await act(() => save.click());
    await flush();
    assert.deepEqual(saved, [
        [
            'movie',
            [
                { categoryId: '007', enabled: false },
                { categoryId: '7', enabled: true },
            ],
            undefined,
        ],
    ]);
    assert.deepEqual(choices, []);
    await click('[role="dialog"] .tv-dialog-header button');
    assert.equal(document.querySelector('[role="dialog"]'), null);
    await act(() => render(null, root));
    await act(async () => {
        for (let i = 0; i < 4; i++)
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
});
test('empty Xtream inventories protect shared defaults until Refresh returns usable categories', async (t) => {
    browser(t);
    const oldRaf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = () => 1;
    t.after(() => {
        globalThis.requestAnimationFrame = oldRaf;
    });
    const { selection, saved } = fixture('shared');
    let rows: { id: string; name: string }[] = [];
    const client = {
        catalogCategories: async () => rows,
    } as unknown as ProviderClient;
    const root = document.createElement('div');
    document.body.append(root);
    const button = (key: string) => {
        const control = document.querySelector<HTMLButtonElement>(
            '[data-focus="' + key + '"]'
        );
        assert.ok(control, key);
        return control;
    };
    const click = async (key: string) => {
        await act(() => button(key).click());
        await act(async () => {
            for (let i = 0; i < 4; i++) await settle();
        });
    };
    const assertReadOnly = async () => {
        for (const action of ['default', 'none', 'all']) {
            const key = 'categories:' + action;
            assert.equal(button(key).disabled, true, key);
            await click(key);
        }
        assert.equal(button('categories:save').disabled, true);
        await click('categories:save');
        assert.deepEqual(saved, []);
        assert.equal(button('categories:refresh').disabled, false);
    };
    await act(() =>
        render(
            h(CategoryPicker, { selection, client, m3u: false, kind: 'live' }),
            root
        )
    );
    await click('live-manage-categories');
    await assertReadOnly();
    rows = [{ id: '', name: 'Missing ID' }];
    await click('categories:refresh');
    await assertReadOnly();
    rows = [{ id: '2', name: 'Group two' }];
    await click('categories:refresh');
    assert.equal(button('categories:default').disabled, false);
    assert.equal(
        button('category-selection:2').getAttribute('aria-pressed'),
        'false'
    );
    await click('category-selection:2');
    await click('categories:save');
    assert.deepEqual(saved, [
        ['live', [{ categoryId: '2', enabled: true }], undefined],
    ]);
    await act(() => render(null, root));
});

test('Live rail drops cached groups when Deselect all returns an empty catalogue', async (t) => {
    browser(t);
    const root = document.createElement('div');
    const { selection } = fixture('shared');
    let ids: string[] = [];
    function Rail({ cleared }: { cleared: boolean }) {
        const fence = cleared ? 'pref-2' : 'pref-1';
        const live = { fence, allows: () => !cleared };
        const categories = cleared ? [] : [{ id: '1', name: 'Group one' }];
        const browse = useLiveBrowse({
            data: { activeId: 'source' },
            route: { view: 'live', kind: 'live', category: '' },
            catalog: { items: [], categories },
            categorySelection: {
                ...selection,
                key: fence,
                projections: { live },
            },
        } as unknown as TvModel);
        ids = browse.categories.map((row) => row.categoryId);
        return null;
    }
    await act(() => render(h(Rail, { cleared: false }), root));
    assert.deepEqual(ids, ['', '1']);
    await act(() => render(h(Rail, { cleared: true }), root));
    assert.deepEqual(ids, [''], 'only All channels remains');
    await act(() => render(null, root));
});

test('Live categories rail management preserves named profile overrides; closing a draft is not a write', async (t) => {
    browser(t);
    const oldRaf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = (callback) =>
        setTimeout(() => callback(0), 0) as unknown as number;
    t.after(() => {
        globalThis.requestAnimationFrame = oldRaf;
    });
    const { selection, saved } = fixture(
        'profile:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    );
    const client = {
        catalogCategories: async () => [
            { id: '1', name: 'French' },
            { id: '2', name: 'Other' },
        ],
    } as unknown as ProviderClient;
    const root = document.createElement('div');
    document.body.append(root);
    const flush = () =>
        act(async () => {
            for (let i = 0; i < 4; i++) await settle();
        });
    const click = async (q: string) => {
        const b = document.querySelector<HTMLButtonElement>(q)!;
        assert.ok(b, q);
        await act(() => b.click());
        await flush();
    };
    await act(() =>
        render(
            h(CategoryPicker, { selection, client, m3u: false, kind: 'live' }),
            root
        )
    );
    await click('[data-focus="live-manage-categories"]');
    assert.equal(
        document
            .querySelector('[data-focus="category-selection:2"]')
            ?.getAttribute('aria-pressed'),
        'false'
    );
    await click('[data-focus="category-selection:2"]');
    assert.equal(saved.length, 0);
    await click('[role="dialog"] .tv-dialog-header button');
    assert.equal(saved.length, 0);
    await click('[data-focus="live-manage-categories"]');
    await click('[aria-label="Reset Other"]');
    const save = Array.from(document.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Save selections (1)'
    )!;
    await act(() => save.click());
    await flush();
    assert.deepEqual(saved, [
        ['live', [{ categoryId: '2', enabled: null }], undefined],
    ]);
    await act(() => render(null, root));
    await act(async () => {
        for (let i = 0; i < 4; i++)
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
});
