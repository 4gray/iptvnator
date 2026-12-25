import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import {
    CategorySelectionSettings,
    CategoryPicker,
} from '@iptvnator/tv/feature';
import type { ProviderClient } from '@iptvnator/tv/util';
import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';
import { browser } from './dom';
import { settle } from './catalog-fixtures';

type Selection = Parameters<typeof CategorySelectionSettings>[0]['selection'];
const fixture = (scope: CategorySelectionSnapshot['address']['scope']) => {
    const snapshot: CategorySelectionSnapshot = {
        version: 1,
        address: {
            instanceId: 'synthetic-instance',
            sourceId: 'source',
            sourceIncarnation: 'incarnation',
            provider: 'xtream',
            section: 'live',
            scope,
        },
        baseline: {
            revision: 1,
            defaultEnabled: true,
            choices: [{ categoryId: '2', enabled: false }],
        },
        overrides: scope === 'shared' ? null : { revision: 0, choices: [] },
        etag: '"pref-1"',
    };
    const saved: unknown[][] = [];
    const selection = {
        status: 'ready',
        error: undefined,
        snapshots: { live: snapshot },
        scope,
        linked: true,
        supported: true,
        key: 'pref-1',
        ready: true,
        saving: false,
        refreshing: false as boolean,
        projections: {},
        sectionOf: () => 'live',
        reload: () => undefined,
        save: async (...args: unknown[]) => {
            saved.push(args);
            return true;
        },
    } satisfies Selection;
    return { selection, saved };
};
test('TV editor explicit shared default save and profile reset inherit; cancel never writes', async (t) => {
    browser(t);
    const client = {
        catalogCategories: async () => [
            { id: '1', name: 'French' },
            { id: '2', name: 'Other' },
        ],
    } as unknown as ProviderClient;
    const root = document.createElement('div');
    const flush = () =>
        act(async () => {
            for (let i = 0; i < 4; i++) await settle();
        });
    const click = async (label: string) => {
        const button = Array.from(root.querySelectorAll('button')).find(
            (b) => b.textContent?.trim() === label
        );
        assert.ok(button, label);
        await act(() => button.click());
        await flush();
    };
    let { selection, saved } = fixture('shared');
    await act(() =>
        render(
            h(CategorySelectionSettings, { selection, client, m3u: false }),
            root
        )
    );
    await flush();
    await click('Choose categories');
    assert.equal(
        root
            .querySelector('[data-focus="category-selection:1"]')
            ?.getAttribute('aria-pressed'),
        'true'
    );
    assert.equal(
        root
            .querySelector('[data-focus="category-selection:2"]')
            ?.getAttribute('aria-pressed'),
        'false'
    );
    await click('Deselect all categories');
    assert.equal(saved.length, 0);
    await click('French');
    await click('Save selections (2)');
    assert.deepEqual(saved, [
        [
            'live',
            [
                { categoryId: '2', enabled: null },
                { categoryId: '1', enabled: true },
            ],
            false,
        ],
    ]);
    await act(() => render(null, root));
    ({ selection, saved } = fixture(
        'profile:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    ));
    await act(() =>
        render(
            h(CategorySelectionSettings, { selection, client, m3u: false }),
            root
        )
    );
    await flush();
    await click('Choose categories');
    await click('Other');
    await click('Cancel changes');
    assert.equal(saved.length, 0);
    const reset = root.querySelector<HTMLButtonElement>(
        '[aria-label="Reset Other"]'
    )!;
    await act(() => reset.click());
    await flush();
    await click('Save selections (1)');
    assert.deepEqual(saved, [
        ['live', [{ categoryId: '2', enabled: null }], undefined],
    ]);
    await act(() => render(null, root));
    await act(async () => {
        for (let i = 0; i < 4; i++)
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
});

test('M3U editor saves ungrouped display row using the exact empty category ID', async (t) => {
    browser(t);
    const client = {
        catalogCategories: async () => [{ id: '', name: 'Ungrouped' }],
    } as unknown as ProviderClient;
    const { selection, saved } = fixture('shared');
    selection.snapshots.live = {
        ...selection.snapshots.live,
        address: { ...selection.snapshots.live.address, provider: 'm3u' },
    };
    const root = document.createElement('div');
    const flush = () =>
        act(async () => {
            for (let i = 0; i < 4; i++) await settle();
        });
    await act(() =>
        render(
            h(CategorySelectionSettings, { selection, client, m3u: true }),
            root
        )
    );
    await flush();
    const open = root.querySelector<HTMLButtonElement>(
        '[data-focus="category-selection:open"]'
    )!;
    await act(() => open.click());
    await flush();
    const button = Array.from(root.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Ungrouped'
    );
    assert.ok(button);
    await act(() => button.click());
    await flush();
    const save = Array.from(root.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Save selections (1)'
    );
    assert.ok(save);
    await act(() => save.click());
    await flush();
    assert.deepEqual(saved, [
        ['live', [{ categoryId: '', enabled: false }], undefined],
    ]);
    await act(() => render(null, root));
    await act(async () => {
        for (let i = 0; i < 4; i++)
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
});

test('opening the TV dropdown refreshes exact preselection, and newer remote revision cancels an uncommitted edit', async (t) => {
    browser(t);
    const client = {
        catalogCategories: async () => [
            { id: '007', name: 'French' },
            { id: '7', name: 'Other' },
        ],
    } as unknown as ProviderClient;
    const { selection, saved } = fixture('shared');
    let reloads = 0;
    selection.reload = () => {
        reloads++;
    };
    selection.snapshots.live = {
        ...selection.snapshots.live,
        baseline: {
            revision: 1,
            defaultEnabled: false,
            choices: [{ categoryId: '007', enabled: true }],
        },
    };
    const root = document.createElement('div');
    const paint = () =>
        act(() =>
            render(
                h(CategorySelectionSettings, { selection, client, m3u: false }),
                root
            )
        );
    const flush = () =>
        act(async () => {
            for (let i = 0; i < 4; i++) await settle();
        });
    await paint();
    assert.equal(
        root.querySelector('[data-focus="category-selection:007"]'),
        null
    );
    await act(() =>
        root
            .querySelector<HTMLButtonElement>(
                '[data-focus="category-selection:open"]'
            )!
            .click()
    );
    await flush();
    assert.equal(reloads, 1);
    const selected = (id: string) =>
        root.querySelector<HTMLButtonElement>(
            `[data-focus="category-selection:${id}"]`
        )!;
    assert.equal(selected('007').getAttribute('aria-pressed'), 'true');
    assert.equal(selected('7').getAttribute('aria-pressed'), 'false');
    await act(() => selected('7').click());
    await flush();
    assert.equal(selected('7').getAttribute('aria-pressed'), 'true');
    selection.snapshots.live = {
        ...selection.snapshots.live,
        baseline: {
            revision: 2,
            defaultEnabled: false,
            choices: [{ categoryId: '7', enabled: true }],
        },
        etag: '"pref-2"',
    };
    selection.key = 'pref-2';
    await paint();
    await flush();
    assert.equal(selected('007').getAttribute('aria-pressed'), 'false');
    assert.equal(selected('7').getAttribute('aria-pressed'), 'true');
    assert.match(
        root.textContent ?? '',
        /Selections changed on another device/
    );
    assert.equal(saved.length, 0);
    await act(() => render(null, root));
    await act(async () => {
        for (let i = 0; i < 4; i++)
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
});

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
