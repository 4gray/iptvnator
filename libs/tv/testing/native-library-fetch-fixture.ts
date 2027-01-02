type Call = { uri: string; payload: Record<string, unknown> };
export const backend = 'https://library.example.test/api';
export const instanceId = 'synthetic-instance';
export const requestUri =
    'luna://com.iptvnator.tv.synthetic.service/libraryRequest';
export const replyUri =
    'luna://com.iptvnator.tv.synthetic.service/libraryReply';

export function mockNative(
    respond: (
        call: Call
    ) => Record<string, unknown> | Promise<Record<string, unknown>>
) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const originalFetch = globalThis.fetch;
    const calls: Call[] = [];
    class Bridge {
        onservicecallback?: (text: string) => void;
        call(uri: string, text: string) {
            const call = { uri, payload: JSON.parse(text) };
            calls.push(call);
            void Promise.resolve(respond(call)).then((reply) =>
                this.onservicecallback?.(JSON.stringify(reply))
            );
        }
        cancel() {
            // The synthetic one-shot bridge has no pending OS operation.
        }
    }
    const host = {
        __IPTVNATOR_LEGACY_FETCH__: true,
        location: { protocol: 'file:' },
        PalmServiceBridge: Bridge,
        PalmSystem: { identifier: 'com.iptvnator.tv.synthetic' },
    };
    Object.defineProperty(globalThis, 'window', {
        value: host,
        configurable: true,
    });
    globalThis.fetch = async () => {
        throw new Error('Unexpected browser fetch');
    };
    return {
        calls,
        host,
        restore() {
            globalThis.fetch = originalFetch;
            if (descriptor)
                Object.defineProperty(globalThis, 'window', descriptor);
            else Reflect.deleteProperty(globalThis, 'window');
        },
    };
}
