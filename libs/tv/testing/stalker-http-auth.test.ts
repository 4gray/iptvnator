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
