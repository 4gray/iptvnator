import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { CategorySelectionSettings } from '@iptvnator/tv/feature';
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
    await click('Deselect all categories');
    assert.equal(saved.length, 0);
    await click('Not selected: French');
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
    await click('Not selected: Other');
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
    const button = Array.from(root.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Selected: Ungrouped'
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
