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

export function useProvider(
    data: UserData,
    storageReady: boolean,
    retry: number,
    options: {
        reset: () => void;
        /** `retryable: false` keeps the notice but skips automatic reconnects. */
        report: (message: string, retryable?: boolean) => void;
        update: (change: (data: UserData) => UserData) => Promise<void>;
    }
) {
    const [result, setResult] = useState<{
        key: string;
        retry: number;
        items: Source['m3uItems'];
        status: 'ready' | 'failed';
    }>();
    const [busy, setBusy] = useState(false);
    const provider = useRef<ProviderClient>();
    const pending = useRef<AbortController>();
    const generation = useRef(0);
    const callbacks = useRef(options);
    callbacks.current = options;
    const active = data.sources.find((s) => s.id === data.activeId);
    const fingerprint = active ? sourceFingerprint(active, data.library) : '';
    const connectionKey = `${fingerprint}:${data.backend}:${data.backendToken}`;
    const enabled = storageReady && !!active;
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
        const abort = new AbortController();
        pending.current = abort;
        const snapshot = { ...active };
        const client = createBrowsingProvider(
            snapshot,
            loggedProviderGateway(data, snapshot),
            data,
            (source) =>
                callbacks.current.update((d) => ({
                    ...d,
                    sources: d.sources.map((s) =>
                        s.id === source.id && !abort.signal.aborted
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
        const attempt = { key: connectionKey, retry, items: active.m3uItems };
        const started = Date.now();
        const elapsed = () => `${((Date.now() - started) / 1000).toFixed(1)} s`;
        tvLog().info(
            'source',
            `Connecting to the ${PROVIDER_NAMES[active.provider]} source (${GATEWAY_NAMES[providerGatewayMode(data, snapshot)]})`
        );
        client
            .connect(abort.signal)
            .then(() => {
                if (!abort.signal.aborted) {
                    tvLog().info('source', `Connected in ${elapsed()}`);
                    callbacks.current.report('');
                    generation.current++;
                    setResult({ ...attempt, status: 'ready' });
                }
            })
            .catch((error) => {
                if (!abort.signal.aborted) {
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
                if (pending.current === abort) pending.current = undefined;
                if (!abort.signal.aborted) setBusy(false);
            });
        return () => {
            abort.abort();
            if (pending.current === abort) pending.current = undefined;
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
        cancel: () => {
            const attempt = pending.current;
            if (!attempt || attempt.signal.aborted) return false;
            pending.current = undefined;
            attempt.abort();
            provider.current?.dispose();
            setBusy(false);
            callbacks.current.report(
                'Connection cancelled. Retry when ready.',
                false
            );
            return true;
        },
        provider,
        ready: status === 'ready' ? generation.current : 0,
        providerFailed: status === 'failed',
        busy,
        connectionKey,
        enabled,
    };
}

/**
 * Back cancels a server setup from any page, but a source connection only from
 * Home, where Back has no page to leave. Elsewhere Back just navigates and the
 * source, often still starting on its own, keeps connecting. True means Back
 * was used up.
 */
export function cancelConnectionOnBack(
    backend: { cancelPending: () => boolean },
    connection: Pick<ReturnType<typeof useProvider>, 'cancel'>,
    view: string,
    fullscreen: boolean
) {
    if (fullscreen) return false;
    const setup = backend.cancelPending();
    if (view !== 'home' || !(setup || connection.cancel())) return false;
    restoreFocus('nav:home');
    return true;
}
