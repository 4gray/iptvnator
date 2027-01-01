import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ServerCatalogueLibrary } from '@iptvnator/tv/data-access';

test('legacy Chromium string-only URLSearchParams sends the exact fenced metadata query', async () => {
    const Original = globalThis.URLSearchParams;
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const calls: Record<string, unknown>[] = [];
    class LegacySearchParams extends Original {
        constructor(init?: ConstructorParameters<typeof Original>[0]) {
            // Chromium 53 coerces record initializers to "[object Object]".
            super(init === undefined ? undefined : String(init));
        }
    }
    class Bridge {
        onservicecallback?: (reply: string) => void;
        call(_uri: string, text: string) {
            calls.push(JSON.parse(text));
            queueMicrotask(() =>
                this.onservicecallback?.(
                    JSON.stringify({
                        returnValue: true,
                        status: 200,
                        body: '{"action":"get_series_info","payload":{"episodes":{}}}',
                    })
                )
            );
        }
        cancel() {
            // The synthetic one-shot bridge has no pending OS operation.
        }
    }
    globalThis.URLSearchParams = LegacySearchParams;
    Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: {
            __IPTVNATOR_LEGACY_FETCH__: true,
            location: { protocol: 'file:' },
            PalmServiceBridge: Bridge,
            PalmSystem: { identifier: 'com.iptvnator.tv.synthetic' },
        },
    });
    try {
        const library = new ServerCatalogueLibrary(
            'https://library.example.test/api',
            'synthetic-token',
            'synthetic-instance'
        );
        assert.deepEqual(
            await library.providerMetadata(
                'source',
                'get_series_info',
                '123',
                '"revision"',
                new AbortController().signal
            ),
            { episodes: {} }
        );
        assert.equal(calls.length, 1);
        assert.equal(
            calls[0].path,
            '/v1/playlists/source/provider-meta?action=get_series_info&mediaId=123'
        );
        assert.equal(calls[0].ifMatch, '"revision"');
    } finally {
        globalThis.URLSearchParams = Original;
        if (previous) Object.defineProperty(globalThis, 'window', previous);
        else Reflect.deleteProperty(globalThis, 'window');
    }
});
