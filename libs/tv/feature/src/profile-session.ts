import { useEffect, useRef, useState } from 'preact/hooks';
import {
    NativePlayer,
    subscribeAccessRenewal,
    ProfileRuntime,
    UserDataRepository,
    UserDataStorage,
    freshClientStateDatabase,
} from '@iptvnator/tv/data-access';
import {
    applyTvTheme,
    initialData,
    type UserData,
    type TvAccessSession,
    type LatestRequest,
} from '@iptvnator/tv/util';
import type { ServerProfileList } from '@iptvnator/shared/interfaces/profiles';
import { bindingOf, useProfileDiscovery } from './profile-discovery';
import { useResumeSourceWarmup } from './use-resume-source-warmup';
import {
    useProfileResumePrefetch,
    type ProfileResumePrefetch,
} from './profile-resume-prefetch';

declare const __TV_SERVER_CLIENT_ENABLED__: boolean;

type View = ReturnType<typeof createView>;
function createView(runtime: ProfileRuntime, key: number) {
    const capture = runtime.capture();
    const abort = new AbortController();
    const owns = () => !abort.signal.aborted && capture.owns();
    const stale = () =>
        Promise.reject(new Error('The TV profile view has changed.'));
    return {
        key,
        abort,
        player: {} as { current?: NativePlayer },
        playbackGate: { blocked: false } as {
            blocked: boolean;
            stop?: () => void;
        },
        owns,
        update: (change: (data: UserData) => UserData) =>
            owns() ? capture.update(change) : stale(),
        playback: {
            owns,
            save: (...args: Parameters<typeof capture.playback.save>) =>
                owns() ? capture.playback.save(...args) : stale(),
        },
    };
}

function useSessionEffects(
    data: UserData,
    repo: { current?: UserDataRepository },
    retryFailedDiscovery: boolean,
    refreshProfiles: () => void
) {
    // A successful catalogue refresh after offline startup is an opportunity
    // to retry discovery, never permission to resume sharing on its own.
    useEffect(() => {
        if (
            retryFailedDiscovery &&
            data.library?.profileSync?.choice === 'all' &&
            !repo.current?.isNamedProfile
        )
            refreshProfiles();
    }, [data.library?.lastSync]);
    useEffect(() => {
        applyTvTheme(data.theme, document.documentElement.style);
    }, [data.theme]);
    useEffect(
        () =>
            subscribeAccessRenewal((previous, next) =>
                repo.current!.renewCloudflare(previous, next)
            ),
        []
    );
}

function useProfileStorage(serverClientOwner?: string) {
    return useRef(
        new UserDataStorage(
            undefined,
            typeof __TV_SERVER_CLIENT_ENABLED__ !== 'undefined' &&
                __TV_SERVER_CLIENT_ENABLED__ &&
                serverClientOwner
                ? () => freshClientStateDatabase(serverClientOwner)
                : undefined
        )
    );
}

function createRepository(
    storage: UserDataStorage,
    changed: (data: UserData) => void,
    serverClientOwner?: string
) {
    return new UserDataRepository(storage, changed, !!serverClientOwner);
}

function profilePlayer(view: { current?: View }) {
    return {
        stop: () => {
            const current = view.current;
            if (!current) return;
            // Retire playback requests only. The previous owner must still
            // be able to commit its checkpoint or retry a failed write.
            current.playbackGate.blocked = true;
            if (current.playbackGate.stop) current.playbackGate.stop();
            else current.player.current?.stop();
        },
        clearDiagnostic: () => view.current?.player.current?.clearDiagnostic(),
    };
}

/**
 * The durable repository outlives the keyed TV view. Every old callback retains
 * its original capture; retiring the view aborts it before a new one mounts.
 */
export function useProfileSession(serverClientOwner?: string) {
    const [data, setData] = useState(initialData);
    const [checked, setChecked] = useState(false);
    const boot = useRef(false);
    const [startupLocked, setStartupLocked] = useState(false);
    const [pickerOpen, setPickerOpen] = useState(false);
    const [profiles, setProfiles] = useState<ServerProfileList>();
    const [knownEnabled, setKnownEnabled] = useState(false);
    const connection = useRef<string>();
    const listedConnection = useRef<string>();
    const [listing, setListing] = useState(false);
    const [listFailed, setListFailed] = useState(false);
    const [listError, setListError] = useState('');
    const [reauthorizationRequired, setReauthorizationRequired] =
        useState(false);
    const [refresh, setRefresh] = useState(0);
    const [retired, setRetired] = useState(false);
    const retiredRef = useRef(false);
    const sequence = useRef(0);
    const storage = useProfileStorage(serverClientOwner);
    const repo = useRef<UserDataRepository>();
    const view = useRef<View>();
    const runtime = useRef<ProfileRuntime>();
    if (!repo.current)
        repo.current = createRepository(
            storage.current,
            setData,
            serverClientOwner
        );
    if (!runtime.current)
        runtime.current = new ProfileRuntime(
            repo.current,
            profilePlayer(view),
            () => {
                view.current?.abort.abort();
                retiredRef.current = true;
                setRetired(true);
            }
        );
    if (!view.current) view.current = createView(runtime.current, 0);
    function renewView() {
        if (view.current) view.current.playbackGate.blocked = false;
        if (!retiredRef.current || !runtime.current || !view.current) return;
        view.current = createView(runtime.current, view.current.key + 1);
        retiredRef.current = false;
        setRetired(false);
    }
    const { storageReady, storageError, retryStorage } = useSavedStorage(
        repo,
        storage,
        view
    );
    const renderView = storageReady && checked && !startupLocked && !retired;
    const resumePrefetch = useProfileResumePrefetch({
        storage: storage.current,
        list: profiles,
        current: () => repo.current!.data,
        pickerOpen,
        ready: !!serverClientOwner && storageReady,
    });
    const picker = pickerActions(resumePrefetch, setPickerOpen, setRefresh);
    useSessionEffects(
        data,
        repo,
        !!serverClientOwner && listFailed,
        picker.refreshProfiles
    );
    useProfileDiscovery({
        storageReady,
        library: data.library,
        refresh,
        boot,
        connection,
        listedConnection,
        repo,
        runtime,
        sequence,
        startupLocked,
        setKnownEnabled,
        setProfiles,
        setPickerOpen,
        setStartupLocked,
        setListError,
        setReauthorizationRequired,
        setListFailed,
        setListing,
        setChecked,
        renewView,
    });

    const resumeSourceWarmup = useResumeSourceWarmup(
        data,
        !!serverClientOwner && storageReady,
        !checked,
        renderView
    );

    const select = profileSelector({
        runtime,
        repo,
        listedConnection,
        sequence,
        renew: renewView,
        prefetch: resumePrefetch,
        selected: () => {
            setStartupLocked(false);
            setPickerOpen(false);
        },
    });
    const named = repo.current.isNamedProfile;
    return {
        data,
        repo,
        view: view.current,
        viewKey: view.current.key,
        storageReady,
        storageError,
        retryStorage,
        renderView,
        resumeSourceWarmup,
        resumePrefetch,
        startupLocked,
        pickerOpen,
        profiles,
        listing,
        listFailed,
        listError,
        reauthorizationRequired,
        reauthorize: (
            previous: TvAccessSession,
            next: TvAccessSession,
            signal: AbortSignal
        ) =>
            restoreCloudflare(repo.current!, previous, next, signal, () => {
                setReauthorizationRequired(false);
                setListError('');
                picker.refreshProfiles();
            }),
        named,
        profileName: viewerName(repo.current, profiles),
        canChoose: knownEnabled || named,
        ...picker,
        select,
    };
}
async function restoreCloudflare(
    repo: UserDataRepository,
    previous: TvAccessSession,
    next: TvAccessSession,
    signal: AbortSignal,
    renewed: () => void
) {
    if (signal.aborted) throw new Error('Sign-in cancelled.');
    await repo.reauthorizeCloudflare(previous, next, signal);
    if (!signal.aborted) renewed();
}

export type ProfileSession = ReturnType<typeof useProfileSession>;

/** Cancel stream resolution at the checkpoint boundary, separately from view retirement. */
export function useProfilePlayback(
    view: View,
    lane: LatestRequest,
    stop: () => void
) {
    useEffect(() => {
        const signal = view.abort.signal;
        const cancel = () => lane.cancel();
        view.playbackGate.stop = stop;
        signal.addEventListener('abort', cancel);
        return () => {
            delete view.playbackGate.stop;
            cancel();
            signal.removeEventListener('abort', cancel);
        };
    }, []);
}

function useSavedStorage(
    repo: { current?: UserDataRepository },
    storage: { current: UserDataStorage },
    view: { current?: View }
) {
    const [storageReady, setStorageReady] = useState(false);
    const [storageError, setStorageError] = useState('');
    const loading = useRef(false);
    async function retryStorage() {
        if (loading.current || storageReady) return;
        loading.current = true;
        setStorageError('');
        try {
            if (!repo.current) throw new Error('TV storage unavailable.');
            await repo.current.load();
            setStorageReady(true);
        } catch {
            setStorageError(
                'Saved TV data could not be read. Your data has not been replaced. Free storage if needed, then retry.'
            );
        } finally {
            loading.current = false;
        }
    }
    useEffect(() => {
        void retryStorage();
        return () => {
            view.current?.player.current?.stop();
            view.current?.abort.abort();
            storage.current.close();
        };
    }, []);
    return { storageReady, storageError, retryStorage };
}

function viewerName(repo: UserDataRepository, profiles?: ServerProfileList) {
    return (
        repo.activeProfile?.name ??
        profiles?.profiles.find((profile) => profile.id === 'default')?.name ??
        'Default'
    );
}

function profileSelector(options: {
    runtime: { current?: ProfileRuntime };
    repo: { current?: UserDataRepository };
    listedConnection: { current?: string };
    sequence: { current: number };
    renew: () => void;
    prefetch: ProfileResumePrefetch;
    selected: () => void;
}) {
    return async (id: string, pin: string, signal: AbortSignal) => {
        const attempt = ++options.sequence.current;
        try {
            const runtime = options.runtime.current;
            const listed = options.listedConnection.current;
            if (
                !runtime ||
                !listed ||
                listed !== bindingOf(options.repo.current?.data.library)
            )
                throw new Error(
                    'The profile list belongs to a previous library. Refresh and choose again.'
                );
            const selection = await runtime.activate(id, pin, signal);
            if (options.sequence.current === attempt) {
                options.prefetch.accept(selection);
                options.selected();
            }
        } finally {
            if (options.sequence.current === attempt) options.renew();
        }
    };
}

function pickerActions(
    prefetch: ProfileResumePrefetch,
    setPickerOpen: (value: boolean) => void,
    setRefresh: (value: (n: number) => number) => void
) {
    const refreshProfiles = () => {
        prefetch.discard();
        setRefresh((n) => n + 1);
    };
    return {
        openPicker: () => {
            setPickerOpen(true);
            refreshProfiles();
        },
        closePicker: () => {
            prefetch.discard();
            setPickerOpen(false);
        },
        refreshProfiles,
    };
}
