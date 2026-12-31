import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProvider, ProviderTransport } from '@iptvnator/tv/data-access';
import {
    compileCategorySelection,
    type CategorySelectionSnapshot,
} from '@iptvnator/shared/interfaces/category-selection';
const signal = new AbortController().signal;
test('M3U ungrouped exact key can override source default independently of nonempty groups', async () => {
    const items = [
        { name: 'Ungrouped title', url: 'https://media.invalid/movie/1.mp4' },
        {
            name: 'Grouped title',
            url: 'https://media.invalid/movie/2.mp4',
            group: { title: 'FR' },
        },
        ...[' ', '  ', 'FR ', ' FR', 'A  B', 'A B'].map((title, index) => ({
            name: 'Synthetic group ' + index,
            url: 'https://media.invalid/movie/group-' + index + '.mp4',
            group: { title },
        })),
    ];
    class Transport extends ProviderTransport {
        async request() {
            return { playlist: { items } };
        }
    }
    const client = createProvider(
        {
            id: 'synthetic',
            provider: 'm3u',
            name: 'Synthetic',
            url: 'https://playlist.invalid/',
        },
        new Transport('https://backend.invalid'),
        async () => undefined
    );
    const snapshot: CategorySelectionSnapshot = {
        version: 1,
        address: {
            instanceId: 'instance',
            sourceId: 'source',
            sourceIncarnation: 'incarnation',
            provider: 'm3u',
            section: 'live',
            scope: 'shared',
        },
        baseline: {
            revision: 1,
            defaultEnabled: false,
            choices: [{ categoryId: '', enabled: true }],
        },
        overrides: null,
        etag: '"ungrouped"',
    };
    try {
        await client.connect(signal);
        const chosen = {
            etag: '"ungrouped"',
            fence: 'ungrouped',
            scope: 'shared' as const,
            restricted: true,
            allows: compileCategorySelection(snapshot),
        };
        const result = await client.catalog(
            'movie',
            '',
            0,
            'title',
            signal,
            'title',
            chosen
        );
        assert.equal(result.total, 1);
        assert.equal(result.items[0].title, 'Ungrouped title');
        const inventory = await client.catalogCategories!('live', signal);
        assert.deepEqual(inventory, [
            { id: '', name: 'Ungrouped' },
            { id: 'FR', name: 'FR' },
            { id: ' ', name: '␠' },
            { id: '  ', name: '␠␠' },
            { id: 'FR ', name: 'FR␠' },
            { id: ' FR', name: '␠FR' },
            { id: 'A  B', name: 'A␠␠B' },
            { id: 'A B', name: 'A B' },
        ]);
    } finally {
        client.dispose();
    }
});
