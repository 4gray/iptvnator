import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    ProviderTransport,
    resolveFavoriteMedia,
} from '@iptvnator/tv/data-access';
import type { Source } from '@iptvnator/tv/util';

for (const variant of ['exact', 'alias', 'repeated'] as const)
    test(`Stalker pages after a coverage gap validate only exact identities (${variant})`, async () => {
        const exact = variant !== 'alias';
        const repeated = variant === 'repeated';
        const source: Source = {
            id: 'synthetic-source',
            libraryId: 'synthetic-library',
            name: 'Synthetic portal',
            provider: 'stalker',
            url: 'https://portal.example',
            endpoint: 'https://portal.example/server/load.php',
            macAddress: '00:00:00:00:00:01',
            full: false,
        };
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) => {
            if (params.action === 'get_all_channels') return { js: [] };
            if (params.action === 'create_link')
                return { js: { cmd: 'https://media.example/channel' } };
            return {
                js: {
                    total_items: repeated ? 2 : 3,
                    max_page_items: repeated ? 1 : 2,
                    data:
                        !repeated && params.p === 1
                            ? [{ id: '99' }]
                            : [
                                  {
                                      id: exact ? '42' : '1042',
                                      stream_id: '42',
                                      cmd: 'https://media.example/channel',
                                  },
                              ],
                },
            };
        };
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        const item = resolveFavoriteMedia(source, {
            instanceId: 'synthetic-instance',
            scope: 'shared',
            sourceId: 'synthetic-library',
            sourceIncarnation: 'first',
            content: { provider: 'stalker', kind: 'live', id: '42' },
        })!;
        try {
            const playback = provider.resolve(
                item,
                new AbortController().signal
            );
            if (exact)
                assert.equal(
                    (await playback).url,
                    'https://media.example/channel'
                );
            else await assert.rejects(playback, /unavailable/);
        } finally {
            provider.dispose();
        }
    });
