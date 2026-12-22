import { useEffect, useRef, useState } from 'preact/hooks';
import {
    NativePlayer,
    ProfileRuntime,
    ServerLibrary,
    UserDataRepository,
    UserDataStorage,
} from '@iptvnator/tv/data-access';
import {
    applyTvTheme,
    initialData,
    type LibrarySettings,
    type UserData,
} from '@iptvnator/tv/util';
import type { ServerProfileList } from '@iptvnator/shared/interfaces/profiles';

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
    const [listing, setListing] = useState(false);
    const [listFailed, setListFailed] = useState(false);
    const [refresh, setRefresh] = useState(0);
    const [retired, setRetired] = useState(false);
    const retiredRef = useRef(false);
    const sequence = useRef(0);
    const [viewKey, setViewKey] = useState(0);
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
                stop: () => view.current?.player.current?.stop(),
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
        if (!retiredRef.current || !runtime.current || !view.current) return;
        view.current = createView(runtime.current, view.current.key + 1);
        retiredRef.current = false;
        setViewKey(view.current.key);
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
        const binding =
            library &&
            JSON.stringify([library.url, library.instanceId, library.token]);
        if (connection.current !== binding) {
            connection.current = binding;
            setKnownEnabled(false);
        }
        const finish = (list?: ServerProfileList, failed = false) => {
            if (abort.signal.aborted) return;
            setProfiles(list?.enabled ? list : undefined);
            if (!failed) setKnownEnabled(!!list?.enabled);
            setListFailed(failed);
            setListing(false);
            if (first) {
                boot.current = true;
                if (list?.enabled) {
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

    async function select(id: string, pin: string, signal: AbortSignal) {
        const attempt = ++sequence.current;
        try {
            if (!runtime.current)
                throw new Error('TV profile session unavailable.');
            await runtime.current.activate(id, pin, signal);
            if (sequence.current !== attempt) return;
            setStartupLocked(false);
            setPickerOpen(false);
        } finally {
            if (sequence.current === attempt) renewView();
        }
    }
    const named = repo.current.isNamedProfile;
    const profileName =
        repo.current.activeProfile?.name ??
        profiles?.profiles.find((profile) => profile.id === 'default')?.name ??
        'Default';
    return {
        data,
        repo,
        view: view.current,
        viewKey,
        storageReady,
        storageError,
        retryStorage,
        renderView: storageReady && checked && !startupLocked && !retired,
        startupLocked,
        pickerOpen,
        profiles,
        listing,
        listFailed,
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
