/** webOS Luna bus access through the app's PalmServiceBridge; absent on other platforms. */
interface Bridge {
    onservicecallback: (text: string) => void;
    call(uri: string, args: string): void;
    cancel(): void;
}
type BridgeConstructor = new () => Bridge;
export type LunaReply = Record<string, unknown>;

function bridgeConstructor(): BridgeConstructor | undefined {
    return typeof window === 'undefined'
        ? undefined
        : (window as unknown as { PalmServiceBridge?: BridgeConstructor })
              .PalmServiceBridge;
}

export const hasLunaBus = () => !!bridgeConstructor();

/**
 * Calls a Luna method and delivers every reply until the returned function
 * closes the call. Unreadable replies and a failed call arrive as undefined.
 */
export function lunaSubscribe(
    uri: string,
    params: Record<string, unknown>,
    onReply: (reply: LunaReply | undefined) => void
): () => void {
    const Bridge = bridgeConstructor();
    if (!Bridge) {
        onReply(undefined);
        return () => undefined;
    }
    const bridge = new Bridge();
    let open = true;
    const close = () => {
        if (!open) return;
        open = false;
        try {
            bridge.cancel();
        } catch {
            /* Completed one-shot bridge. */
        }
    };
    bridge.onservicecallback = (text) => {
        if (!open) return;
        let reply: LunaReply | undefined;
        try {
            const value: unknown = JSON.parse(text);
            reply =
                value && typeof value === 'object'
                    ? (value as LunaReply)
                    : undefined;
        } catch {
            reply = undefined;
        }
        onReply(reply);
    };
    try {
        bridge.call(uri, JSON.stringify(params));
    } catch {
        close();
        onReply(undefined);
    }
    return close;
}

/** One reply, bounded by a deadline and the caller's signal. */
export function lunaCall(
    uri: string,
    params: Record<string, unknown>,
    signal: AbortSignal,
    timeout = 2000
): Promise<LunaReply | undefined> {
    if (!bridgeConstructor() || signal.aborted)
        return Promise.resolve(undefined);
    return new Promise((resolve) => {
        let done = false;
        let close = () => undefined as void;
        const finish = (reply?: LunaReply) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            signal.removeEventListener('abort', cancel);
            close();
            resolve(reply);
        };
        const cancel = () => finish();
        const timer = setTimeout(cancel, timeout);
        signal.addEventListener('abort', cancel);
        close = lunaSubscribe(uri, params, finish);
        if (done) close();
    });
}
