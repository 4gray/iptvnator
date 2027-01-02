import { libraryCredentialKey } from '@iptvnator/tv/data-access';
import { restoreFocus } from '@iptvnator/tv/ui';
import { useEffect, useRef, useState } from 'preact/hooks';
import {
    catalogFingerprint,
    createBrowsingProvider,
    describeError,
    exceedsSizeLimit,
    loggedProviderGateway,
    providerGatewayMode,
    pruneStoredCatalogs,
    ProviderUnavailableError,
    tvLog,
    XtreamAccountError,
} from '@iptvnator/tv/data-access';
import type { ProviderClient, Source, UserData } from '@iptvnator/tv/util';
import { SIZE_LIMIT_ADVICE } from './use-catalog';

const ACCOUNT_ADVICE: Record<XtreamAccountError['reason'], string> = {
    expired:
        'This Xtream subscription has expired. Renew it with your provider, then retry.',
    disabled:
        'Your provider has disabled this Xtream account. Contact them to reactivate it, then retry.',
    rejected:
        'The provider did not accept this username and password. Check them in Sources, or ask your provider whether the account is active.',
};
const PROVIDER_NAMES = { xtream: 'Xtream', stalker: 'Stalker', m3u: 'M3U' };
const GATEWAY_NAMES = {
    server: 'home server',
    device: 'TV service',
    direct: 'this TV',
};

function failureMessage(error: unknown, backend: string) {
    if (error instanceof ProviderUnavailableError) return error.message;
    if (error instanceof XtreamAccountError)
        return ACCOUNT_ADVICE[error.reason];
    if (exceedsSizeLimit(error)) return SIZE_LIMIT_ADVICE;
    return backend
        ? 'The request failed. Check your source and backend, then retry.'
        : 'The request failed. Check your source and this TV’s network, then retry.';
}

function retryableConnectionFailure(error: unknown) {
    return (
        !(error instanceof XtreamAccountError) &&
        !(error instanceof ProviderUnavailableError && !error.retryable) &&
        !exceedsSizeLimit(error)
    );
}

/** A change to any of these needs a new connection. */
const sourceFingerprint = (source: Source, library: UserData['library']) =>
    JSON.stringify([
        source.id,
        source.provider,
        source.url,
        source.username,
        source.password,
        source.macAddress,
        source.serialNumber,
        source.deviceId1,
        source.deviceId2,
        source.signature1,
        source.signature2,
        source.userAgent,
        source.referrer,
        source.origin,
        source.searchBrowsing,
        ...(source.searchBrowsing === 'server'
            ? [
                  source.libraryId,
                  library?.url,
                  libraryCredentialKey(library),
                  library?.instanceId,
              ]
            : []),
    ]);

type ProviderAttempt = {
    key: string;
    retry: number;
    items: Source['m3uItems'];
};
function useProviderAttempt(
    connectionKey: string,
    retry: number,
    items: Source['m3uItems'],
    enabled: boolean,
    callbacks: { current: { owns: () => boolean; userInitiated: boolean } }
) {
    const explicitRetryConsumed = useRef<number>();
    const latest = useRef({ connectionKey, retry, items, enabled });
    latest.current = { connectionKey, retry, items, enabled };
    return (attempt: ProviderAttempt) => {
        const abort = new AbortController();
        // An explicitly requested retry can be cancelled once, not later
        // passive reconnects using the same retry generation.
        const userInitiated =
            callbacks.current.userInitiated &&
            explicitRetryConsumed.current !== attempt.retry;
        if (userInitiated) explicitRetryConsumed.current = attempt.retry;
        return {
            userInitiated,
            abort,
            owns: () =>
                !abort.signal.aborted &&
                callbacks.current.owns() &&
                latest.current.enabled &&
                latest.current.connectionKey === attempt.key &&
                latest.current.retry === attempt.retry &&
                latest.current.items === attempt.items,
        };
    };
}

interface ProviderOptions {
    owns: () => boolean;
    userInitiated: boolean;
    reset: () => void;
    /** A non-retryable notice skips automatic reconnects. */
    report: (message: string, retryable?: boolean) => void;
    update: (change: (data: UserData) => UserData) => Promise<void>;
}

export function useProvider(
    data: UserData,
    storageReady: boolean,
    retry: number,
    options: ProviderOptions
) {
    const [result, setResult] = useState<
        ProviderAttempt & { status: 'ready' | 'failed' }
    >();
    const [busy, setBusy] = useState(false);
    const provider = useRef<ProviderClient>();
    const manualSwitch = useRef<string>();
    const pending = useRef<ReturnType<ReturnType<typeof useProviderAttempt>>>();
    const generation = useRef(0);
    const callbacks = useRef(options);
    callbacks.current = options;
    const active = data.sources.find((s) => s.id === data.activeId);
    const fingerprint = active ? sourceFingerprint(active, data.library) : '';
    const connectionKey = `${fingerprint}:${data.backend}:${data.backendToken}`;
    const enabled = storageReady && !!active;
    const createAttempt = useProviderAttempt(
        connectionKey,
        retry,
        active?.m3uItems,
        enabled,
        callbacks
    );
    // Stored lists of removed sources, or saved under old credentials, are deleted.
    const library = data.sources
        .map((s) => `${s.id}:${catalogFingerprint(s)}`)
        .join('\n');
    useEffect(() => {
        if (storageReady) void pruneStoredCatalogs(data.sources);
    }, [storageReady, library]);
    const status =
        enabled &&
        result?.key === connectionKey &&
        result.retry === retry &&
        result.items === active?.m3uItems
            ? result.status
            : undefined;
    useEffect(() => {
        setResult(undefined);

        callbacks.current.reset();
        provider.current?.dispose();
        if (!storageReady || !active) {
            setBusy(false);
            return;
        }
        const attempt = { key: connectionKey, retry, items: active.m3uItems };
        const request = createAttempt(attempt);
        if (manualSwitch.current === active.id) {
            manualSwitch.current = undefined;
            request.userInitiated = true;
        }
        const { abort } = request;
        pending.current = request;
        const snapshot = { ...active };
        const client = createBrowsingProvider(
            snapshot,
            loggedProviderGateway(data, snapshot),
            data,
            (source) =>
                callbacks.current.update((d) => ({
                    ...d,
                    sources: d.sources.map((s) =>
                        s.id === source.id && request.owns()
                            ? {
                                  ...s,
                                  endpoint: source.endpoint,
                                  full: source.full,
                                  token: source.token,
                              }
                            : s
                    ),
                }))
        );
        provider.current = client;
        setBusy(true);
        callbacks.current.report('');
        const started = Date.now();
        const elapsed = () => `${((Date.now() - started) / 1000).toFixed(1)} s`;
        tvLog().info(
            'source',
            `Connecting to the ${PROVIDER_NAMES[active.provider]} source (${GATEWAY_NAMES[providerGatewayMode(data, snapshot)]})`
        );
        client
            .connect(abort.signal)
            .then(() => {
                if (request.owns()) {
                    tvLog().info('source', `Connected in ${elapsed()}`);
                    callbacks.current.report('');
                    generation.current++;
                    setResult({ ...attempt, status: 'ready' });
                }
            })
            .catch((error) => {
                if (request.owns()) {
                    tvLog().warn(
                        'source',
                        `Connection failed after ${elapsed()}: ${describeError(error)}`
                    );
                    setResult({ ...attempt, status: 'failed' });
                    // A refused account, a missing home server or a playlist
                    // over a size limit stays so until someone acts.
                    callbacks.current.report(
                        failureMessage(
                            error,
                            providerGatewayMode(data, snapshot) === 'server'
                                ? 'server'
                                : ''
                        ),
                        retryableConnectionFailure(error)
                    );
                }
            })
            .finally(() => {
                if (request.owns()) setBusy(false);
                if (pending.current === request) pending.current = undefined;
            });
        return () => {
            abort.abort();
            if (pending.current === request) pending.current = undefined;
            client.dispose();
        };
    }, [
        fingerprint,
        active?.m3uItems,
        data.backend,
        data.backendToken,
        storageReady,
        retry,
    ]);
    return {
        cancel: () =>
            cancelProviderAttempt(
                pending,
                provider,
                setBusy,
                callbacks.current.report
            ),
        provider,
        manualSwitch,
        ready: status === 'ready' ? generation.current : 0,
        providerFailed: status === 'failed',
        busy,
        connectionKey,
        enabled,
    };
}

export function cancelProviderAttempt(
    pending: {
        current?: {
            abort: AbortController;
            owns: () => boolean;
            userInitiated: boolean;
        };
    },
    provider: { current?: ProviderClient },
    setBusy: (busy: boolean) => void,
    report: (message: string, retryable?: boolean) => void
) {
    const attempt = pending.current;
    if (!attempt?.userInitiated || !attempt.owns()) return false;
    pending.current = undefined;
    attempt.abort.abort();
    provider.current?.dispose();
    setBusy(false);
    report('Connection cancelled. Retry when ready.', false);
    return true;
}

/**
 * Back cancels a server setup from any page, but an explicit source connection only from
 * Home, where Back has no page to leave. Passive startup/reconnect and
 * all other navigation keep the source connecting. True means Back
 * was used up.
 */
export function cancelConnectionOnBack(
    backend: { cancelPending: () => boolean },
    connection: Pick<ReturnType<typeof useProvider>, 'cancel'>,
    view: string,
    fullscreen: boolean,
    owns: () => boolean = () => true
) {
    // A retired view or open profile picker must not abort the active source.
    if (!owns()) return true;
    if (fullscreen) return false;
    const setup = backend.cancelPending();
    if (view !== 'home' || !(setup || connection.cancel())) return false;
    restoreFocus('nav:home');
    return true;
}
