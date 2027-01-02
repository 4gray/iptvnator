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
import { useProfileReselectPolicy } from './profile-reselect-policy';
import { pickerActions } from './profile-picker-actions';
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
    const policy = useProfileReselectPolicy();
    const { profiles, refresh } = policy;
    const [knownEnabled, setKnownEnabled] = useState(false);
    const connection = useRef<string>();
    const listedConnection = useRef<string>();
    const [listing, setListing] = useState(false);
    const [listFailed, setListFailed] = useState(false);
    const [listError, setListError] = useState('');
    const [reauthorizationRequired, setReauthorizationRequired] =
        useState(false);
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
        list: listing || listFailed ? undefined : profiles,
        current: () => repo.current!.data,
        pickerOpen,
        ready: !!serverClientOwner && storageReady,
    });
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
        setProfiles: (list) =>
            policy.publishProfiles(list, listedConnection.current),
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

    const actions = profileSessionActions({
        runtime,
        repo,
        view,
        listedConnection,
        sequence,
        policy,
        canReselect:
            renderView &&
            pickerOpen &&
            !listing &&
            !listFailed &&
            !reauthorizationRequired,
        prefetch: resumePrefetch,
        renew: renewView,
        setPickerOpen,
        setStartupLocked,
        setReauthorizationRequired,
        setListError,
    });
    useSessionEffects(
        data,
        repo,
        !!serverClientOwner && listFailed,
        actions.refreshProfiles
    );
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
        named,
        profileName: viewerName(repo.current, profiles),
        canChoose: knownEnabled || named,
        ...actions,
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

function profileSessionActions(options: {
    runtime: { current?: ProfileRuntime };
    repo: { current?: UserDataRepository };
    view: { current?: View };
    listedConnection: { current?: string };
    sequence: { current: number };
    policy: ReturnType<typeof useProfileReselectPolicy>;
    canReselect: boolean;
    prefetch: ProfileResumePrefetch;
    renew: () => void;
    setPickerOpen: (value: boolean) => void;
    setStartupLocked: (value: boolean) => void;
    setReauthorizationRequired: (value: boolean) => void;
    setListError: (value: string) => void;
}) {
    const { policy, view, repo, listedConnection, setPickerOpen } = options;
    const picker = pickerActions(
        options.prefetch,
        setPickerOpen,
        policy.refreshList
    );
    const reselectCurrent = (id: string) =>
        options.canReselect &&
        !!view.current?.owns() &&
        !view.current.playbackGate.blocked &&
        policy.reselect(
            id,
            repo.current,
            listedConnection.current,
            picker.closePicker
        );
    async function select(id: string, pin: string, signal: AbortSignal) {
        if (!pin && !signal.aborted && reselectCurrent(id)) return;
        const attempt = ++options.sequence.current;
        policy.begin(attempt);
        try {
            const runtime = options.runtime.current;
            const listed = listedConnection.current;
            if (
                !runtime ||
                !listed ||
                listed !== bindingOf(repo.current?.data.library)
            )
                throw new Error(
                    'The profile list belongs to a previous library. Refresh and choose again.'
                );
            const selection = await runtime.activate(id, pin, signal);
            if (options.sequence.current === attempt) {
                policy.remember(repo.current);
                options.prefetch.accept(selection);
                options.setStartupLocked(false);
                setPickerOpen(false);
            }
        } finally {
            policy.finish(attempt);
            if (options.sequence.current === attempt) options.renew();
        }
    }
    return {
        ...picker,
        reselectCurrent,
        select,
        reauthorize: (
            previous: TvAccessSession,
            next: TvAccessSession,
            signal: AbortSignal
        ) =>
            restoreCloudflare(repo.current!, previous, next, signal, () => {
                options.setReauthorizationRequired(false);
                options.setListError('');
                picker.refreshProfiles();
            }),
    };
}
