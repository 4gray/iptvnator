import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    hydrateStalkerFavorite,
    resolveFavoriteEntries,
    resolveFavoriteMedia,
    createProvider,
    ProviderTransport,
} from '@iptvnator/tv/data-access';
import {
    m3uFavoriteReference,
    favoriteAddressKey,
    type FavoriteAddress,
} from '@iptvnator/shared/interfaces/favorites-sync';
import type { Source } from '@iptvnator/tv/util';
const source: Source = {
    id: 'tv',
    libraryId: 'server',
    provider: 'stalker',
    name: 'Synthetic portal',
    url: 'https://portal.example',
    full: false,
};
const address: FavoriteAddress = {
    instanceId: 'instance',
    scope: 'shared',
    sourceId: 'server',
    sourceIncarnation: 'first',
    content: { provider: 'stalker', kind: 'live', id: '42' },
};
const signal = () => new AbortController().signal;

test('received Stalker favorites resolve a local command by typed ID, never by title', async () => {
    const item = resolveFavoriteMedia(source, address, {
        title: 'Synthetic channel',
    })!;
    const hydrated = await hydrateStalkerFavorite(
        item,
        async () => ({
            js: {
                data: [
                    {
                        id: '43',
                        name: item.title,
                        cmd: 'https://stream.example/wrong',
                    },
                    {
                        id: '42',
                        name: 'Renamed channel',
                        cmd: 'https://stream.example/right',
                    },
                ],
                total_items: 2,
                max_page_items: 2,
            },
        }),
        signal()
    );
    assert.equal(hydrated.raw.cmd, 'https://stream.example/right');
    assert.equal(hydrated.id, item.id);
});

test('Stalker playback resolves received commands without changing local playback', async () => {
    class Gateway extends ProviderTransport {
        override async request(
            _source: Source,
            _route: 'stalker' | 'xtream' | 'parse',
            params: Record<string, string | number>
        ) {
            if (params.action === 'get_ordered_list')
                return {
                    js: {
                        data: [
                            { id: '42', cmd: 'https://stream.example/live' },
                        ],
                        total_items: 1,
                        max_page_items: 1,
                    },
                };
            return { js: { cmd: 'https://stream.example/live' } };
        }
    }
    const provider = createProvider(
        source,
        new Gateway('https://backend.example'),
        async () => undefined,
        undefined
    );
    try {
        const item = resolveFavoriteMedia(source, address)!;
        assert.equal(
            (await provider.resolve(item, signal())).url,
            'https://stream.example/live'
        );
    } finally {
        provider.dispose();
    }
});

test('URL M3U favorites resolve through the receiving TV gateway', async () => {
    const m3u: Source = {
        ...source,
        provider: 'm3u',
        url: 'https://playlist.example/list.m3u',
    };
    const content = await m3uFavoriteReference('https://stream.example/live');
    const key = { ...address, content };
    class Gateway extends ProviderTransport {
        calls = 0;
        override async request() {
            this.calls++;
            return {
                playlist: {
                    items: [
                        {
                            url: 'https://stream.example/live',
                            name: 'Synthetic channel',
                        },
                    ],
                },
            };
        }
    }
    const gateway = new Gateway('https://backend.example');
    const media = await resolveFavoriteEntries(
        m3u,
        [{ address: key, state: { revision: 1, member: true } }],
        gateway,
        signal()
    );
    assert.equal(gateway.calls, 1);
    assert.equal(
        media.get(favoriteAddressKey(key))?.raw.url,
        'https://stream.example/live'
    );
});
