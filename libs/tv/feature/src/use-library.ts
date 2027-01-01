import { useEffect, useRef, useState } from 'preact/hooks';
import {
    disconnectLibrary,
    LibraryError,
    mergeServerProfileLibrary,
    ServerLibrary,
    type TvPairedDevice,
    validateAccess,
    chooseProfileSync,
    sameVerifiedSyncConnection,
    resetProfileSyncConnection,
    validProfileSyncGrant,
} from '@iptvnator/tv/data-access';
import {
    LatestRequest,
    type UserData,
    type TvAccessSession,
} from '@iptvnator/tv/util';

declare const __TV_SERVER_CLIENT_ENABLED__: boolean;

export function useLibrary(
    data: UserData,
    ready: boolean,
    playing: boolean,
    update: (change: (data: UserData) => UserData) => Promise<void>
) {
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState('');
    const [error, setError] = useState('');
    const latest = useRef({ data, playing, update });
    latest.current = { data, playing, update };
    const lane = useRef(new LatestRequest());
    const running = useRef(false);

    function sync(
        url?: string,
        token?: string,
        sourceId?: string,
        expectedInstance?: string,
        access?: TvAccessSession,
        personalSync?: 'all' | 'local'
    ) {
        return syncLibrary(
            { latest, lane, running, setBusy, setStatus, setError },
            url,
            token,
            sourceId,
            expectedInstance,
            access,
            personalSync
        );
    }

    async function disconnect() {
        lane.current.cancel();
        running.current = false;
        setBusy(false);
        try {
            await latest.current.update(disconnectLibrary);
            setError('');
            setStatus('Disconnected. Sources remain on this TV.');
        } catch {
            setError('Library settings could not be saved.');
        }
    }
    const refresh = useRef(() => void sync());
    refresh.current = () => {
        if (
            !running.current &&
            !latest.current.playing &&
            document.visibilityState !== 'hidden'
        )
            void sync();
    };
    useAutomaticRefresh(ready, refresh, lane, running);
    const context = {
        latest,
        lane,
        running,
        setBusy,
        setError,
        setStatus,
        sync,
    };
    return {
        busy,
        status,
        error,
        connect: (url: string, token: string, personalSync?: 'all' | 'local') =>
            sync(url, token, undefined, undefined, undefined, personalSync),
        setPersonalSync: (choice: 'all' | 'local') => {
            const saved = latest.current.data.library;
            return saved
                ? sync(
                      saved.url,
                      saved.token,
                      undefined,
                      saved.instanceId,
                      saved.access,
                      choice
                  )
                : Promise.resolve();
        },
        connectPaired: (
            device: TvPairedDevice,
            signal: AbortSignal,
            choice?: 'all' | 'local'
        ) => connectPairedLibrary(context, device, signal, choice),
        connectAccess: (
            access: TvAccessSession,
            signal: AbortSignal,
            choice?: 'all' | 'local'
        ) =>
            connectPairedLibrary(context, accessDevice(access), signal, choice),
        refresh: () => sync(),
        upload: (sourceId: string) => sync(undefined, undefined, sourceId),
        disconnect,
    };
}

function syncChoiceForResult(
    saved: UserData['library'],
    result: Awaited<ReturnType<ServerLibrary['read']>>,
    preferServer: boolean,
    personalSync: 'all' | 'local' | undefined,
    client: ServerLibrary
) {
    const sameOwnerAtStart = sameVerifiedSyncConnection(saved, result.settings);
    const previousGrant = sameOwnerAtStart
        ? validProfileSyncGrant(saved)
        : undefined;
    const choice = preferServer
        ? (personalSync ?? previousGrant?.choice)
        : undefined;
    const syncVerified =
        !!(result.settings.token || result.settings.access?.deviceKey) &&
        client.supportsPersonalSync(result.settings.instanceId);
    return { choice, syncVerified };
}

async function syncLibrary(
    {
        latest,
        lane,
        running,
        setBusy,
        setStatus,
        setError,
    }: Omit<PairedLibraryContext, 'sync'>,
    url?: string,
    token?: string,
    sourceId?: string,
    expectedInstance?: string,
    access?: TvAccessSession,
    personalSync?: 'all' | 'local'
) {
    const snapshot = latest.current;
    if (snapshot.playing) {
        setError('Stop playback before refreshing the server library.');
        return;
    }
    const saved = snapshot.data.library;
    if (url === undefined && !saved) return;
    const job = lane.current.start();
    running.current = true;
    setBusy(true);
    setError('');
    setStatus('Connecting…');
    try {
        const client = createLibraryClient(
            saved,
            url,
            token,
            expectedInstance,
            access
        );
        const source = sourceId
            ? snapshot.data.sources.find(
                  (s) => s.id === sourceId && !s.libraryId
              )
            : undefined;
        const preferServer =
            typeof __TV_SERVER_CLIENT_ENABLED__ !== 'undefined' &&
            __TV_SERVER_CLIENT_ENABLED__;
        const result = source
            ? await client.upload(source, job.signal, preferServer)
            : await client.read(job.signal, preferServer);
        if (!lane.current.owns(job)) return;
        const { choice, syncVerified } = syncChoiceForResult(
            saved,
            result,
            preferServer,
            personalSync,
            client
        );
        if (!lane.current.owns(job)) return;
        await latest.current.update((current) => {
            if (!lane.current.owns(job)) throw new Error('Cancelled');
            if (latest.current.playing)
                throw new LibraryError(
                    'Library refresh deferred while playing. Saved sources are unchanged.'
                );
            return mergeServerProfileLibrary(
                current,
                result,
                preferServer,
                choice,
                syncVerified
            );
        });
        if (lane.current.owns(job))
            setStatus(
                choice === 'all' && !syncVerified
                    ? 'Connected. Personal sync needs a verified paired device and all three server capabilities.'
                    : `Connected - ${result.sources.length} server sources`
            );
    } catch (failure) {
        if (lane.current.owns(job)) {
            setStatus('Not synchronized');
            setError(
                failure instanceof LibraryError
                    ? failure.message
                    : 'Library was not saved. Check TV storage and retry.'
            );
        }
    } finally {
        if (lane.current.owns(job)) {
            running.current = false;
            setBusy(false);
        }
    }
}

function useAutomaticRefresh(
    ready: boolean,
    refresh: { current: () => void },
    lane: { current: LatestRequest },
    running: { current: boolean }
) {
    useEffect(() => {
        if (!ready) return;
        refresh.current();
        const visible = () => refresh.current();
        const timer = setInterval(visible, 60000);
        document.addEventListener('visibilitychange', visible);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', visible);
            lane.current.cancel();
            running.current = false;
        };
    }, [ready]);
}

function accessDevice(access: TvAccessSession) {
    const backend = access.origin + '/api';
    validateAccess(access, backend, access.instanceId);
    return { backend, instanceId: access.instanceId, token: '', access };
}

function createLibraryClient(
    saved: UserData['library'],
    url?: string,
    token?: string,
    expectedInstance?: string,
    access?: TvAccessSession
) {
    return new ServerLibrary(
        url ?? saved?.url ?? '',
        token ?? saved?.token ?? '',
        expectedInstance ??
            (url === undefined ? (saved?.instanceId ?? '') : ''),
        access ?? (url === undefined ? saved?.access : undefined)
    );
}

interface PairedLibraryContext {
    latest: {
        current: {
            data: UserData;
            playing: boolean;
            update: (change: (data: UserData) => UserData) => Promise<void>;
        };
    };
    lane: { current: LatestRequest };
    running: { current: boolean };
    setBusy: (value: boolean) => void;
    setError: (value: string) => void;
    setStatus: (value: string) => void;
    sync: (
        url: string,
        token: string,
        sourceId: undefined,
        expectedInstance: string,
        access?: TvAccessSession
    ) => Promise<void>;
}

/** A one-time approved device must be saved before attempting the catalogue. */
async function connectPairedLibrary(
    {
        latest,
        lane,
        running,
        setBusy,
        setError,
        setStatus,
        sync,
    }: PairedLibraryContext,
    device: TvPairedDevice & { access?: TvAccessSession },
    signal: AbortSignal,
    personalSync?: 'all' | 'local'
) {
    if (signal.aborted || latest.current.playing)
        throw new Error('Pairing cancelled.');
    const job = lane.current.start();
    const cancel = () => {
        if (lane.current.owns(job)) job.abort();
    };
    signal.addEventListener('abort', cancel);
    running.current = true;
    setBusy(true);
    setError('');
    setStatus('Saving approved pairing.');
    const check = () => {
        if (signal.aborted || !lane.current.owns(job) || latest.current.playing)
            throw new Error('Pairing cancelled.');
    };
    try {
        const client = new ServerLibrary(
            device.backend,
            device.token,
            device.instanceId,
            device.access
        );
        // Verify public identity without the approved token, even when
        // the viewer selected the same address a previous time.
        const instanceId = await client.identify(job.signal);
        check();
        const serverMode =
            typeof __TV_SERVER_CLIENT_ENABLED__ !== 'undefined' &&
            __TV_SERVER_CLIENT_ENABLED__;
        const choice = serverMode ? personalSync : undefined;
        await latest.current.update((current) => {
            check();
            const same =
                current.library?.instanceId === instanceId &&
                current.library.url === client.url;
            const retained = same ? current : disconnectLibrary(current);
            const settings = {
                url: client.url,
                token: device.token,
                ...(device.access ? { access: device.access } : {}),
                instanceId,
                lastSync: retained.library?.lastSync ?? 0,
                originals: retained.library?.originals ?? {},
            };
            const sameOwner = sameVerifiedSyncConnection(
                current.library,
                settings
            );
            const bound =
                sameOwner && current.library?.profileSync
                    ? {
                          ...settings,
                          profileSync: current.library.profileSync,
                          ...(current.library.resumePrefetch !== undefined
                              ? {
                                    resumePrefetch:
                                        current.library.resumePrefetch,
                                }
                              : {}),
                          ...(current.library.resumePrefetchDisabled !==
                          undefined
                              ? {
                                    resumePrefetchDisabled:
                                        current.library.resumePrefetchDisabled,
                                }
                              : {}),
                      }
                    : settings;
            return {
                ...(serverMode && !sameOwner
                    ? resetProfileSyncConnection(retained)
                    : retained),
                library:
                    choice !== undefined
                        ? chooseProfileSync(bound, choice)
                        : bound,
            };
        });
        // The IndexedDB write has committed. An interrupted refresh must
        // not discard this credential or require another one-time claim.
        if (lane.current.owns(job) && !signal.aborted)
            void sync(
                client.url,
                device.token,
                undefined,
                instanceId,
                device.access
            );
    } catch (failure) {
        if (lane.current.owns(job)) {
            setStatus('Pairing not saved');
            setError(
                failure instanceof LibraryError
                    ? failure.message
                    : 'Library pairing was not saved. Check TV storage and retry.'
            );
        }
        throw failure;
    } finally {
        signal.removeEventListener('abort', cancel);
        if (lane.current.signal === job.signal) {
            running.current = false;
            setBusy(false);
        }
    }
}
