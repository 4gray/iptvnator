import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBrowsingProvider } from '@iptvnator/tv/data-access';
import { source, library } from './server-catalog-fixture';

test('current native catalogue fence reuses verified source revision across bounded pages and revalidates after refusal', async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const calls: Array<{
        path: string;
        requireCatalogueFence?: boolean;
        ifMatch?: string;
    }> = [];
    let refusal = false,
        changed = false;
    class Bridge {
        onservicecallback?: (text: string) => void;
        call(_uri: string, raw: string) {
            const p = JSON.parse(raw);
            calls.push(p);
            const catalogue = p.path.includes('/catalog?');
            const path = new URL('https://fixture.example' + p.path);
            const value =
                p.path === '/v1/instance'
                    ? {
                          service: 'iptvnator',
                          apiVersion: 1,
                          storage: 'server',
                          instanceId: library.instanceId,
                          auth: 'token',
                          capabilities: [
                              'xtream-catalogue-v1',
                              'xtream-catalogue-fenced-v1',
                          ],
                      }
                    : catalogue
                      ? {
                            items: Array.from({ length: 40 }, (_, i) => ({
                                stream_id: 1 + i,
                                name: 'Synthetic',
                                category_id: '7',
                            })),
                            total: 120,
                            page: Number(path.searchParams.get('page')),
                            limit: 40,
                            revision: 1,
                            sourceEtag: '"generation-1"',
                            categories: [{ id: '7', name: 'Synthetic' }],
                        }
                      : {
                            _id: source.libraryId,
                            title: source.name,
                            serverUrl: source.url,
                            username: source.username,
                            password: changed ? 'replacement' : source.password,
                        };
            const status = catalogue && refusal ? 412 : 200;
            queueMicrotask(() =>
                this.onservicecallback?.(
                    JSON.stringify({
                        returnValue: true,
                        status,
                        headers: { etag: '"generation-1"' },
                        body: JSON.stringify(value),
                    })
                )
            );
        }
        cancel() {
            /* synthetic */
        }
    }
    Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: {
            PalmServiceBridge: Bridge,
            PalmSystem: { identifier: 'com.iptvnator.tv.synthetic' },
            location: { protocol: 'file:' },
            __IPTVNATOR_LEGACY_FETCH__: true,
        },
    });
    const provider = createBrowsingProvider(
        source,
        { clear: () => undefined, request: async () => ({}) },
        { library },
        async () => undefined
    );
    const signal = new AbortController().signal;
    try {
        const results = await Promise.all([
            provider.catalog('movie', '', 0, '', signal, 'recent'),
            provider.catalog('live', '', 0, '', signal, 'recent'),
        ]);
        assert.ok(results.every((result) => result.items.length === 40));
        assert.equal(calls.length, 4);
        assert.equal(calls[2].requireCatalogueFence, true);
        assert.equal(calls[3].requireCatalogueFence, true);
        assert.equal(calls.filter((c) => c.path === '/v1/instance').length, 1);
        assert.equal(
            calls.filter((c) => c.path === '/v1/playlists/stored-source')
                .length,
            1
        );
        await provider.catalog('live', '', 1, '', signal, 'recent');
        assert.equal(calls.length, 5);
        assert.equal(calls[4].ifMatch, '"generation-1"');
        assert.equal(calls[4].requireCatalogueFence, true);
        refusal = true;
        await assert.rejects(
            provider.catalog('movie', '', 0, '', signal, 'recent')
        );
        changed = true;
        const before = calls.length;
        await assert.rejects(
            provider.catalog('movie', '', 0, '', signal, 'recent')
        );
        assert.deepEqual(
            calls.slice(before).map((c) => c.path),
            ['/v1/instance', '/v1/playlists/stored-source']
        );
    } finally {
        provider.dispose();
        if (original) Object.defineProperty(globalThis, 'window', original);
        else Reflect.deleteProperty(globalThis, 'window');
    }
});
