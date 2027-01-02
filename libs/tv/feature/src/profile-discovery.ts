import { libraryCredentialKey } from '@iptvnator/tv/data-access';
import { useEffect } from 'preact/hooks';
import {
    ProfileCheckpointError,
    CloudflareRenewalError,
    ProfileRuntime,
    ServerLibrary,
    UserDataRepository,
} from '@iptvnator/tv/data-access';
import type { LibrarySettings } from '@iptvnator/tv/util';
import type { ServerProfileList } from '@iptvnator/shared/interfaces/profiles';
import { knownProtectedDefault, rememberDefaultPolicy } from './profile-policy';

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
            library.instanceId,
            library.access
        );
        const list = await Promise.race([
            client.listProfiles(abort.signal),
            new Promise<never>((_resolve, reject) => {
                timer = setTimeout(
                    () => {
                        cancel();
                        reject(new Error('Profile discovery unavailable.'));
                    },
                    library.access ? 35000 : 3000
                );
            }),
        ]);
        return {
            list,
            personalSync:
                !!list && client.supportsPersonalSync(library.instanceId),
        };
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
    }
}

export function bindingOf(library?: LibrarySettings) {
    return (
        library &&
        JSON.stringify([
            library.url,
            library.instanceId,
            libraryCredentialKey(library),
        ])
    );
}

type ProfileDiscoveryOptions = {
    storageReady: boolean;
    library?: LibrarySettings;
    refresh: number;
    boot: { current: boolean };
    connection: { current?: string };
    listedConnection: { current?: string };
    repo: { current?: UserDataRepository };
    runtime: { current?: ProfileRuntime };
    sequence: { current: number };
    startupLocked: boolean;
    setKnownEnabled: (value: boolean) => void;
    setProfiles: (value?: ServerProfileList) => void;
    setPickerOpen: (value: boolean) => void;
    setStartupLocked: (value: boolean) => void;
    setListError: (value: string) => void;
    setReauthorizationRequired: (value: boolean) => void;
    setListFailed: (value: boolean) => void;
    setListing: (value: boolean) => void;
    setChecked: (value: boolean) => void;
    renewView: () => void;
};

export function useProfileDiscovery(options: ProfileDiscoveryOptions) {
    const {
        storageReady,
        library,
        refresh,
        boot,
        connection,
        listedConnection,
        repo,
        runtime,
        sequence,
        setKnownEnabled,
        setProfiles,
        setPickerOpen,
        setStartupLocked,
        setListError,
        setReauthorizationRequired,
        setListFailed,
        setListing,
        renewView,
    } = options;
    useEffect(() => {
        if (!storageReady) return;
        const abort = new AbortController();
        const first = !boot.current;
        const binding = bindingOf(library);
        if (connection.current !== binding) {
            connection.current = binding;
            setKnownEnabled(false);
        }
        const finish = async (
            list?: ServerProfileList,
            failed = false,
            personalSync = false
        ) => {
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
                if (
                    !(await returnToDefaultOnDisabled({
                        sequence,
                        runtime,
                        repo,
                        library,
                        binding,
                        abort,
                        setPickerOpen,
                        setStartupLocked,
                        setListError,
                        setListFailed,
                        setListing,
                        renewView,
                    }))
                )
                    return;
            } else if (
                library &&
                defaultSyncAuthorized(
                    repo.current,
                    list,
                    library,
                    first,
                    failed
                )
            ) {
                // Only a current verified unprotected Default can initialize automatic consent.
                try {
                    await repo.current?.confirmDefaultSync(
                        library,
                        abort.signal,
                        personalSync
                    );
                } catch {
                    if (abort.signal.aborted) return;
                }
            }
            settleProfileDiscovery(options, list, failed, first);
        };
        if (!library) {
            finish();
            return;
        }
        setListing(true);
        setListFailed(false);
        setListError('');
        setReauthorizationRequired(false);
        // Retain already verified cards during a same-connection refresh.
        // Selection always performs its independent current authorization.
        if (listedConnection.current !== binding) setProfiles(undefined);
        void discoverProfiles(library, abort.signal).then(
            ({ list, personalSync }) => finish(list, false, personalSync),
            (error: unknown) => {
                if (abort.signal.aborted) return;
                if (error instanceof CloudflareRenewalError) {
                    setListError(error.message);
                    setReauthorizationRequired(error.reauthorizationRequired);
                    // A refused grant cannot establish the household policy.
                    // Offer recovery even when the TV has no saved PIN hint.
                    if (first && error.reauthorizationRequired) {
                        setStartupLocked(true);
                        setPickerOpen(true);
                    }
                }
                return finish(undefined, true);
            }
        );
        return () => abort.abort();
    }, [
        storageReady,
        library?.url,
        libraryCredentialKey(library),
        library?.instanceId,
        refresh,
    ]);
}

function defaultSyncAuthorized(
    repo: UserDataRepository | undefined,
    list: ServerProfileList | undefined,
    library: LibrarySettings,
    first: boolean,
    failed: boolean
) {
    return (
        !failed &&
        !repo?.isNamedProfile &&
        (list?.enabled === false ||
            (!list && !knownProtectedDefault(library)) ||
            (list?.enabled &&
                !first &&
                list.profiles.some(
                    (profile) =>
                        profile.id === 'default' &&
                        !profile.hasPin &&
                        !profile.kids
                )))
    );
}

function settleProfileDiscovery(
    options: ProfileDiscoveryOptions,
    list: ServerProfileList | undefined,
    failed: boolean,
    first: boolean
) {
    const {
        library,
        repo,
        startupLocked,
        setKnownEnabled,
        setStartupLocked,
        setPickerOpen,
        setListFailed,
        setListing,
        boot,
        setChecked,
    } = options;
    // An unsupported capability is not verified disabled policy.
    failed ||=
        !!library &&
        !list &&
        (!!repo.current?.isNamedProfile || knownProtectedDefault(library));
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
}

async function returnToDefaultOnDisabled(options: {
    sequence: { current: number };
    runtime: { current?: ProfileRuntime };
    repo: { current?: UserDataRepository };
    library: LibrarySettings;
    binding?: string;
    abort: AbortController;
    setPickerOpen: (value: boolean) => void;
    setStartupLocked: (value: boolean) => void;
    setListError: (value: string) => void;
    setListFailed: (value: boolean) => void;
    setListing: (value: boolean) => void;
    renewView: () => void;
}) {
    const {
        sequence,
        runtime,
        repo,
        library,
        binding,
        abort,
        setPickerOpen,
        setStartupLocked,
        setListError,
        setListFailed,
        setListing,
        renewView,
    } = options;
    const attempt = ++sequence.current;
    try {
        const currentRuntime = runtime.current;
        if (!currentRuntime) throw new Error('Profile runtime unavailable.');
        await currentRuntime.returnToDefault(async () => {
            const confirmed = await discoverProfiles(library, abort.signal);
            if (
                abort.signal.aborted ||
                binding !== bindingOf(repo.current?.data.library) ||
                !confirmed.list ||
                confirmed.list.enabled
            )
                throw new Error('Server profile policy changed.');
            return confirmed.personalSync;
        }, abort.signal);
        if (abort.signal.aborted || sequence.current !== attempt) return false;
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
        return false;
    } finally {
        if (sequence.current === attempt) renewView();
    }
    return true;
}
