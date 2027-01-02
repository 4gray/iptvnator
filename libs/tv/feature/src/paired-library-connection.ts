import {
    chooseProfileSync,
    disconnectLibrary,
    LibraryError,
    resetProfileSyncConnection,
    retainedSyncPreferences,
    sameVerifiedSyncConnection,
    ServerLibrary,
    type TvPairedDevice,
} from '@iptvnator/tv/data-access';
import type {
    LatestRequest,
    TvAccessSession,
    UserData,
} from '@iptvnator/tv/util';

declare const __TV_SERVER_CLIENT_ENABLED__: boolean;

export interface PairedLibraryContext {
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
export async function connectPairedLibrary(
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
            const bound = {
                ...settings,
                ...retainedSyncPreferences(
                    sameOwner ? current.library : undefined
                ),
            };
            return {
                ...(serverMode && !sameOwner
                    ? resetProfileSyncConnection(retained)
                    : retained),
                library:
                    choice !== undefined
                        ? chooseProfileSync(
                              bound,
                              choice,
                              false,
                              choice === 'local'
                          )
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
