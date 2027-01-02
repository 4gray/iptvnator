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
    validProfileSyncGrant,
} from '@iptvnator/tv/data-access';
import {
    LatestRequest,
    type UserData,
    type TvAccessSession,
} from '@iptvnator/tv/util';
import {
    connectPairedLibrary,
    type PairedLibraryContext,
} from './paired-library-connection';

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
            if (!saved) return Promise.resolve();
            if (choice === 'local')
                return keepPersonalDataLocal(context, saved);
            return sync(
                saved.url,
                saved.token,
                undefined,
                saved.instanceId,
                saved.access,
                choice
            );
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

/** Revoking consent must also work during an offline or stalled refresh. */
async function keepPersonalDataLocal(
    {
        latest,
        lane,
        running,
        setBusy,
        setStatus,
        setError,
    }: PairedLibraryContext,
    saved: NonNullable<UserData['library']>
) {
    const job = lane.current.start();
    running.current = true;
    setBusy(true);
    setStatus('');
    setError('');
    try {
        await latest.current.update((current) => {
            if (
                !current.library ||
                !sameVerifiedSyncConnection(saved, current.library)
            )
                throw new Error('Library changed.');
            return {
                ...current,
                library: chooseProfileSync(
                    current.library,
                    'local',
                    false,
                    true
                ),
            };
        });
        if (lane.current.owns(job)) setStatus('Viewing data stays on this TV.');
    } catch {
        if (lane.current.owns(job))
            setError('Library settings could not be saved.');
    } finally {
        if (lane.current.owns(job)) {
            running.current = false;
            setBusy(false);
        }
    }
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
        const syncVerified =
            !!(result.settings.token || result.settings.access?.deviceKey) &&
            client.supportsPersonalSync(result.settings.instanceId);
        let pendingVerification = false;
        await latest.current.update((current) => {
            if (!lane.current.owns(job)) throw new Error('Cancelled');
            if (latest.current.playing)
                throw new LibraryError(
                    'Library refresh deferred while playing. Saved sources are unchanged.'
                );
            // A refresh may have started before a local opt-out was committed.
            let choice = preferServer ? personalSync : undefined;
            if (
                preferServer &&
                !choice &&
                sameVerifiedSyncConnection(current.library, result.settings)
            )
                choice = validProfileSyncGrant(current.library)?.choice;
            pendingVerification = choice === 'all' && !syncVerified;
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
                pendingVerification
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
