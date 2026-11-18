import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    ProviderRequestError,
    ProviderTransport,
    resolveFavoriteMedia,
} from '@iptvnator/tv/data-access';
import type { Source } from '@iptvnator/tv/util';

for (const status of [401, 403])
    test(`a second upstream Stalker HTTP ${status} stops fallback after one repair`, async () => {
        const source: Source = {
            id: 'synthetic-source',
            name: 'Synthetic portal',
            provider: 'stalker',
            url: 'https://portal.example',
            endpoint: 'https://portal.example/server/load.php',
            macAddress: '00:00:00:00:00:01',
            token: 'synthetic-stale-token',
            full: false,
        };
        const transport = new ProviderTransport('https://backend.example');
        let handshakes = 0,
            rejected = 0,
            fallbacks = 0;
        transport.request = async (_source, _route, params) => {
            if (params.action === 'handshake') {
                handshakes++;
                return { js: { token: 'synthetic-fresh-token' } };
            }
            if (params.action === 'get_all_channels') {
                rejected++;
                throw new ProviderRequestError(status, true);
            }
            if (params.action === 'get_ordered_list') {
                fallbacks++;
                return {
                    js: {
                        total_items: 1,
                        data: [
                            {
                                id: '42',
                                cmd: 'https://media.example/channel',
                                use_http_tmp_link: 0,
                                wowza_tmp_link: 0,
                            },
                        ],
                    },
                };
            }
            return { js: {} };
        };
        const item = resolveFavoriteMedia(source, {
            instanceId: 'synthetic-server',
            scope: 'shared',
            sourceId: 'synthetic-library',
            sourceIncarnation: 'first',
            content: { provider: 'stalker', kind: 'live', id: '42' },
        });
        assert(item);
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        try {
            await assert.rejects(
                provider.resolve(item, new AbortController().signal),
                /Stalker.*rejected|account access/i
            );
            assert.equal(rejected, 2);
            assert.equal(handshakes, 1);
            assert.equal(fallbacks, 0);
        } finally {
            provider.dispose();
        }
    });

test('playback joining an existing catalog repair cannot authenticate a second time', async () => {
    const source: Source = {
        id: 'synthetic-source',
        name: 'Synthetic portal',
        provider: 'stalker',
        url: 'https://portal.example',
        endpoint: 'https://portal.example/server/load.php',
        macAddress: '00:00:00:00:00:01',
        token: 'synthetic-stale-token',
        full: false,
    };
    const transport = new ProviderTransport('https://backend.example');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    let started!: () => void;
    const repairing = new Promise<void>((resolve) => {
        started = resolve;
    });
    let joined!: () => void;
    const joining = new Promise<void>((resolve) => {
        joined = resolve;
    });
    let handshakes = 0,
        links = 0,
        repaired = false;
    transport.request = async (_source, _route, params) => {
        if (params.action === 'handshake') {
            handshakes++;
            started();
            await gate;
            repaired = true;
            return { js: { token: 'synthetic-repaired-token' } };
        }
        if (
            params.action === 'get_all_channels' ||
            params.action === 'get_ordered_list'
        ) {
            if (!repaired) {
                if (handshakes) joined();
                return 'Authorization failed.';
            }
            const data = [
                {
                    id: '42',
                    cmd: 'synthetic-provider-command',
                    use_http_tmp_link: 1,
                },
            ];
            return {
                js:
                    params.action === 'get_all_channels'
                        ? data
                        : { data, total_items: 1, max_page_items: 1 },
            };
        }
        if (params.action === 'create_link') {
            links++;
            return 'Authorization failed.';
        }
        return { js: {} };
    };
    const provider = createProvider(source, transport, async () => undefined);
    try {
        const catalog = provider.catalog(
            'live',
            '',
            0,
            '',
            new AbortController().signal
        );
        await repairing;
        const item = resolveFavoriteMedia(source, {
            instanceId: 'synthetic-instance',
            scope: 'shared',
            sourceId: 'synthetic-library',
            sourceIncarnation: 'first',
            content: { provider: 'stalker', kind: 'live', id: '42' },
        })!;
        const failed = assert.rejects(
            provider.resolve(item, new AbortController().signal),
            /Stalker.*rejected|session changed|account access/i
        );
        await joining;
        release();
        await Promise.all([catalog, failed]);
        assert.equal(handshakes, 1);
        assert.equal(links, 1);
    } finally {
        release();
        provider.dispose();
    }
});
