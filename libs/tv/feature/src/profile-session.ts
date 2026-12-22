import { useEffect, useRef, useState } from 'preact/hooks';
import {
    NativePlayer,
    ProfileRuntime,
    ProfileCheckpointError,
    ServerLibrary,
    UserDataRepository,
    UserDataStorage,
} from '@iptvnator/tv/data-access';
import {
    applyTvTheme,
    initialData,
    type LibrarySettings,
    type UserData,
    type LatestRequest,
} from '@iptvnator/tv/util';
import type { ServerProfileList } from '@iptvnator/shared/interfaces/profiles';
import { knownProtectedDefault, rememberDefaultPolicy } from './profile-policy';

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
            save: (progress: Parameters<typeof capture.playback.save>[0]) =>
                owns() ? capture.playback.save(progress) : stale(),
        },
    };
}

/** A slow or older server must not turn TV startup into a long network wait. */
async function discoverProfiles(library: LibrarySettings, signal: AbortSignal) {
    const abort = new AbortController();
    const cancel = () => abort.abort();
    signal.addEventListener('abort', cancel);
    if (signal.aborted) cancel();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const client = new ServerLibrary(
            library.url,
            library.token,
            library.instanceId
        );
        return await Promise.race([
            client.listProfiles(abort.signal),
            new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => {
                    cancel();
                    reject(new Error('Profile discovery unavailable.'));
                }, 3000);
            }),
        ]);
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
    }
}

/**
 * The durable repository outlives the keyed TV view. Every old callback retains
 * its original capture; retiring the view aborts it before a new one mounts.
 */
export function useProfileSession() {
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
    const [refresh, setRefresh] = useState(0);
    const [retired, setRetired] = useState(false);
    const retiredRef = useRef(false);
    const sequence = useRef(0);
    const storage = useRef(new UserDataStorage());
    const repo = useRef<UserDataRepository>();
    const view = useRef<View>();
    const runtime = useRef<ProfileRuntime>();
    if (!repo.current)
        repo.current = new UserDataRepository(storage.current, setData);
    if (!runtime.current)
        runtime.current = new ProfileRuntime(
            repo.current,
            {
                stop: () => {
                    const current = view.current;
                    if (!current) return;
                    // Retire only playback requests now. The old profile must
                    // still own its checkpoint and any progress retry.
                    current.playbackGate.blocked = true;
                    if (current.playbackGate.stop) current.playbackGate.stop();
                    else current.player.current?.stop();
                },
                clearDiagnostic: () =>
                    view.current?.player.current?.clearDiagnostic(),
            },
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
    useEffect(() => {
        applyTvTheme(data.theme, document.documentElement.style);
    }, [data.theme]);
    const library = data.library;
    useEffect(() => {
        if (!storageReady) return;
        const abort = new AbortController();
        const first = !boot.current;
        const binding = bindingOf(library);
        if (connection.current !== binding) {
            connection.current = binding;
            setKnownEnabled(false);
        }
        const finish = async (list?: ServerProfileList, failed = false) => {
            if (abort.signal.aborted) return;
            listedConnection.current = list?.enabled ? binding : undefined;
            setProfiles(list?.enabled ? list : undefined);
            // Only an explicit, authenticated disabled list changes a live
            // named owner. Recheck after saving its final checkpoint so an
            // enabled (possibly PIN-protected) Default cannot be entered.
            if (
                !failed &&
                list?.enabled === false &&
                repo.current?.isNamedProfile &&
                library
            ) {
                const attempt = ++sequence.current;
                try {
                    const currentRuntime = runtime.current;
                    if (!currentRuntime)
                        throw new Error('Profile runtime unavailable.');
                    await currentRuntime.returnToDefault(async () => {
                        const confirmed = await discoverProfiles(
                            library,
                            abort.signal
                        );
                        if (
                            abort.signal.aborted ||
                            binding !== bindingOf(repo.current?.data.library) ||
                            !confirmed ||
                            confirmed.enabled
                        )
                            throw new Error('Server profile policy changed.');
                    }, abort.signal);
                    if (abort.signal.aborted || sequence.current !== attempt)
                        return;
                    setPickerOpen(false);
                    setStartupLocked(false);
                } catch (error) {
                    if (!abort.signal.aborted && sequence.current === attempt) {
                        setListError(
                            error instanceof ProfileCheckpointError
                                ? error.message
                                : 'Could not verify disabled server profiles. Retry before switching.'
                        );
                        setListFailed(true);
                        setListing(false);
                    }
                    return;
                } finally {
                    if (sequence.current === attempt) renewView();
                }
            }
            // An unsupported capability is not verified disabled policy.
            failed ||=
                !!library &&
                !list &&
                (!!repo.current?.isNamedProfile ||
                    knownProtectedDefault(library));
            const protectedOffline =
                failed && !!library && knownProtectedDefault(library);
            if (!failed) {
                if (library) rememberDefaultPolicy(library, list);
                setKnownEnabled(!!list?.enabled);
                if (!list?.enabled && startupLocked) {
                    setStartupLocked(false);
                    setPickerOpen(false);
                }
            } else if (protectedOffline) setKnownEnabled(true);
            setListFailed(failed);
            setListing(false);
            if (first) {
                boot.current = true;
                if (list?.enabled || protectedOffline) {
                    setStartupLocked(true);
                    setPickerOpen(true);
                }
                setChecked(true);
            }
        };
        if (!library) {
            finish();
            return;
        }
        setListing(true);
        setListFailed(false);
        setListError('');
        setProfiles(undefined);
        void discoverProfiles(library, abort.signal).then(
            (list) => finish(list),
            () => finish(undefined, true)
        );
        return () => abort.abort();
    }, [
        storageReady,
        library?.url,
        library?.token,
        library?.instanceId,
        refresh,
    ]);

    const select = profileSelector({
        runtime,
        repo,
        listedConnection,
        sequence,
        renew: renewView,
        selected: () => {
            setStartupLocked(false);
            setPickerOpen(false);
        },
    });
    const named = repo.current.isNamedProfile;
    const profileName = viewerName(repo.current, profiles);
    return {
        data,
        repo,
        view: view.current,
        viewKey: view.current.key,
        storageReady,
        storageError,
        retryStorage,
        renderView: storageReady && checked && !startupLocked && !retired,
        startupLocked,
        pickerOpen,
        profiles,
        listing,
        listFailed,
        listError,
        named,
        profileName,
        canChoose: knownEnabled || named,
        openPicker: () => {
            setPickerOpen(true);
            setRefresh((n) => n + 1);
        },
        closePicker: () => setPickerOpen(false),
        refreshProfiles: () => setRefresh((n) => n + 1),
        select,
    };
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

function bindingOf(library?: LibrarySettings) {
    return (
        library &&
        JSON.stringify([library.url, library.instanceId, library.token])
    );
}

function profileSelector(options: {
    runtime: { current?: ProfileRuntime };
    repo: { current?: UserDataRepository };
    listedConnection: { current?: string };
    sequence: { current: number };
    renew: () => void;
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
            await runtime.activate(id, pin, signal);
            if (options.sequence.current === attempt) options.selected();
        } finally {
            if (options.sequence.current === attempt) options.renew();
        }
    };
}
