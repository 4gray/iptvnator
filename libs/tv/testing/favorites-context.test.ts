import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ServerFavorites, librarySource } from '@iptvnator/tv/data-access';
import type { Playlist } from '@iptvnator/shared/interfaces';
const document = (fields: Partial<Playlist>): Playlist => ({
    _id: 'source',
    title: 'Synthetic source',
    count: 0,
    importDate: '',
    lastUsage: '',
    autoRefresh: false,
    ...fields,
});
const portal = {
    portalUrl: 'https://portal.example/c',
    macAddress: '00:1a:79:00:00:01',
};
const cases: {
    name: string;
    fields: Partial<Playlist>;
    endpoint?: string;
    replacement?: Partial<Playlist>;
    rejected?: boolean;
}[] = [
    {
        name: 'accepts a stored M3U without a URL',
        fields: {
            playlist: {
                items: [
                    {
                        url: 'https://stream.example/live',
                        name: 'Synthetic channel',
                    },
                ],
            },
        },
    },
    {
        name: 'accepts the configured Stalker address after endpoint discovery',
        fields: portal,
        endpoint: 'https://portal.example/server/load.php',
    },
    {
        name: 'accepts a Stalker source published using its discovered endpoint',
        fields: portal,
        endpoint: 'https://portal.example/server/load.php',
        replacement: { portalUrl: 'https://portal.example/server/load.php' },
    },
    {
        name: 'rejects a replacement Stalker account',
        fields: portal,
        endpoint: 'https://portal.example/server/load.php',
        replacement: { macAddress: '00:1a:79:00:00:02' },
        rejected: true,
    },
    {
        name: 'rejects a replacement Stalker portal',
        fields: portal,
        endpoint: 'https://portal.example/server/load.php',
        replacement: { portalUrl: 'https://other.example/c' },
        rejected: true,
    },
    {
        name: 'rejects a replacement Xtream account',
        fields: {
            serverUrl: 'https://portal.example',
            username: 'synthetic-user',
        },
        replacement: { username: 'other-user' },
        rejected: true,
    },
    {
        name: 'rejects a stored M3U replaced with a URL source',
        fields: { playlist: { items: [] } },
        replacement: { url: 'https://playlist.example/list.m3u' },
        rejected: true,
    },
];
for (const scenario of cases) {
    test(`favorite context ${scenario.name}`, async (t) => {
        const initial = document(scenario.fields);
        const source = {
            ...librarySource(initial, 'instance'),
            endpoint: scenario.endpoint,
        };
        const remote = { ...initial, ...scenario.replacement };
        const context = {
            sourceId: 'source',
            sourceIncarnation: 'first',
            provider: librarySource(remote, 'instance').provider,
        };
        t.mock.method(globalThis, 'fetch', async (input: unknown) =>
            Response.json(
                String(input).includes('/playlists/') ? remote : context
            )
        );
        const result = new ServerFavorites(
            'https://library.example',
            '',
            'instance'
        ).context('source', new AbortController().signal, source);
        if (scenario.rejected)
            await assert.rejects(result, /source has changed/);
        else assert.deepEqual(await result, context);
    });
}
