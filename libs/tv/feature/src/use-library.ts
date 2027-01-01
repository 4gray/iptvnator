import { useEffect, useRef, useState } from 'preact/hooks';
import {
    disconnectLibrary,
    LibraryError,
    mergeLibrary,
    ServerLibrary,
    type TvPairedDevice,
    validateAccess,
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

    async function sync(
        url?: string,
        token?: string,
        sourceId?: string,
        expectedInstance?: string,
        access?: TvAccessSession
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
            await latest.current.update((current) => {
                if (!lane.current.owns(job)) throw new Error('Cancelled');
                if (latest.current.playing)
                    throw new LibraryError(
                        'Library refresh deferred while playing. Saved sources are unchanged.'
                    );
                const same =
                    current.library?.instanceId ===
                        result.settings.instanceId &&
                    current.library.url === result.settings.url;
                return mergeLibrary(
                    same ? current : disconnectLibrary(current),
                    {
                        ...result.settings,
                        ...(same &&
                        current.library?.access &&
                        result.settings.access?.deviceKey ===
                            current.library.access.deviceKey
                            ? { access: current.library.access }
                            : {}),
                        originals: same
                            ? (current.library?.originals ?? {})
                            : {},
                    },
                    result.sources
                );
            });
            if (lane.current.owns(job))
                setStatus(
                    `Connected · ${result.sources.length} server sources`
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
        connect: (url: string, token: string) => sync(url, token),
        connectPaired: (device: TvPairedDevice, signal: AbortSignal) =>
            connectPairedLibrary(context, device, signal),
        connectAccess: (access: TvAccessSession, signal: AbortSignal) =>
            connectPairedLibrary(context, accessDevice(access), signal),
        refresh: () => sync(),
        upload: (sourceId: string) => sync(undefined, undefined, sourceId),
        disconnect,
    };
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
    signal: AbortSignal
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
        await latest.current.update((current) => {
            check();
            const same =
                current.library?.instanceId === instanceId &&
                current.library.url === client.url;
            const retained = same ? current : disconnectLibrary(current);
            return {
                ...retained,
                library: {
                    url: client.url,
                    token: device.token,
                    ...(device.access ? { access: device.access } : {}),
                    instanceId,
                    lastSync: retained.library?.lastSync ?? 0,
                    originals: retained.library?.originals ?? {},
                },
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
