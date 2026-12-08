import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    deviceServiceLocator,
    readDeviceServiceLog,
} from '@iptvnator/tv/data-access';

/** Stand-in for webOS PalmServiceBridge: each start reports the given port. */
function installBridge(t: { after(fn: () => void): void }, port: number) {
    class Bridge {
        onservicecallback: (text: string) => void = () => undefined;
        call() {
            setTimeout(() =>
                this.onservicecallback(
                    JSON.stringify({
                        returnValue: true,
                        protocol: 1,
                        port,
                        token: 'device-token',
                    })
                )
            );
        }
        cancel() {
            /* Subscription closed. */
        }
    }
    const scope = globalThis as { window?: unknown };
    scope.window = { PalmServiceBridge: Bridge };
    t.after(() => delete scope.window);
}

test('Diagnostics reads the service that replaced one that stopped answering', async (t) => {
    installBridge(t, 45001);
    // The located service stops answering before Luna reports anything.
    await deviceServiceLocator()?.locate(new AbortController().signal);
    installBridge(t, 45002);
    t.mock.method(globalThis, 'fetch', async (url: string) => {
        if (new URL(url).port !== '45002') throw new TypeError('refused');
        return Response.json({
            entries: [{ at: 1, level: 'info', text: 'Service started' }],
        });
    });
    const entries = await readDeviceServiceLog(new AbortController().signal);
    assert.deepEqual(
        entries.map((entry) => entry.text),
        ['Service started']
    );
});
