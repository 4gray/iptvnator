import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ServerLibrary } from '@iptvnator/tv/data-access';
import { url, id, instance, adult, list, info } from './server-profile-fixture';

for (const scenario of ['unchanged', 'changed', 'refused'] as const) {
    const changed = scenario === 'changed';
    test(`native profile activation fences revision without duplicate identity requests (changed=${scenario})`, async () => {
        const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
        const paths: string[] = [];
        let reads = 0;
        class Bridge {
            onservicecallback?: (raw: string) => void;
            call(_uri: string, text: string) {
                const payload = JSON.parse(text);
                paths.push(payload.path);
                const isInstance = payload.path === '/v1/instance';
                const value = isInstance
                    ? info
                    : payload.path.endsWith('/unlock')
                      ? { unlocked: true }
                      : { ...list, revision: changed && ++reads > 1 ? 2 : 1 };
                // Native service verifies identity before every nonpublic operation.
                setTimeout(
                    () =>
                        this.onservicecallback?.(
                            JSON.stringify({
                                returnValue: true,
                                status: scenario === 'refused' ? 401 : 200,
                                body: JSON.stringify(value),
                            })
                        ),
                    isInstance ? 50 : 100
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
        try {
            const client = new ServerLibrary(url, 'synthetic-token', instance);
            if (scenario === 'refused')
                await assert.rejects(
                    client.selectProfile(
                        id,
                        '1234',
                        new AbortController().signal
                    )
                );
            else if (changed)
                await assert.rejects(
                    client.selectProfile(
                        id,
                        '1234',
                        new AbortController().signal
                    ),
                    /changed/
                );
            else
                assert.deepEqual(
                    await client.selectProfile(
                        id,
                        '1234',
                        new AbortController().signal
                    ),
                    adult
                );
            assert.deepEqual(
                paths,
                scenario === 'refused'
                    ? ['/v1/profiles']
                    : [
                          '/v1/profiles',
                          `/v1/profiles/${id}/unlock`,
                          '/v1/profiles',
                      ]
            );
        } finally {
            if (original) Object.defineProperty(globalThis, 'window', original);
            else Reflect.deleteProperty(globalThis, 'window');
        }
    });
}
