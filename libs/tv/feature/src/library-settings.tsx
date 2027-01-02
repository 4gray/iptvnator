import { CloudflarePairingDialog } from './cloudflare-pairing-dialog';
import { BrowsingSettings } from './browsing-settings';
import { asName, TvSelect } from '@iptvnator/tv/ui';
import { validProfileSyncGrant } from '@iptvnator/tv/data-access';
import { phonePairingAvailable } from '@iptvnator/tv/util';
import { useLayoutEffect, useState } from 'preact/hooks';
import type { TvModel } from './use-tv';
import { DevicePairingDialog } from './device-pairing-dialog';
import { LibrarySharingSettings } from './library-sharing-settings';
import { ResumePrefetchSettings } from './resume-prefetch-settings';
import {
    ServerProfileSyncChoice,
    serverProfileSyncEnabled,
    type ProfileSyncChoice,
} from './server-profile-sync-choice';

declare const __TV_SERVER_CLIENT_ENABLED__: boolean;

export function LibrarySettings({ tv }: { tv: TvModel }) {
    if (tv.namedProfile)
        return (
            <section class="source-form" aria-label="Server library">
                <h2>Server library</h2>
                <p class="muted">
                    Return to the Default profile before changing the server
                    library connection or copying sources.
                </p>
                <LibrarySharingSettings tv={tv} />
            </section>
        );
    return <DefaultLibrarySettings tv={tv} />;
}
function DefaultLibrarySettings({ tv }: { tv: TvModel }) {
    const saved = tv.data.library;
    const { url: savedUrl, token: savedToken } = saved ?? {
        url: '',
        token: '',
    };
    const [url, setUrl] = useState(savedUrl);
    const [token, setToken] = useState(savedToken);
    const [pairing, setPairing] = useState<{
        url: string;
        choice?: ProfileSyncChoice;
    }>();
    const serverMode = serverProfileSyncEnabled();
    // Only an explicit change can authorize a new server or pairing.
    const [syncChoice, setSyncChoice] = useState<ProfileSyncChoice>();
    const same = saved && url === savedUrl && token === savedToken;
    const currentChoice = same ? validProfileSyncGrant(saved)?.choice : 'local';
    const [sourceId, setSourceId] = useState('');
    useLayoutEffect(() => {
        setUrl(savedUrl);
        setToken(savedToken);
        setSyncChoice(undefined);
    }, [
        savedUrl,
        savedToken,
        saved?.instanceId,
        saved?.access?.deviceKey,
        saved?.profileSync?.choice,
    ]);
    return (
        <section class="source-form" aria-label="Server library">
            <h2>Server library</h2>
            <p class="muted">
                {serverMode
                    ? 'Connect to your server and choose how personal viewing data is shared.'
                    : 'Share sources with your self-hosted PWA. Viewing progress stays on this TV.'}
            </p>
            <form
                onSubmit={(event) => {
                    event.preventDefault();
                    if (serverMode && same) {
                        if (syncChoice)
                            void tv.library.setPersonalSync(syncChoice);
                        else void tv.library.refresh();
                        return;
                    }
                    void tv.library.connect(
                        url,
                        token,
                        serverMode ? syncChoice : undefined
                    );
                }}
            >
                <label>
                    Library server URL
                    <input
                        type="url"
                        data-focus="library:url"
                        required
                        value={url}
                        placeholder="http://nas:4333/api"
                        onInput={(event) => {
                            setUrl(event.currentTarget.value);
                            setToken('');
                            setSyncChoice(undefined);
                        }}
                    />
                </label>
                <label>
                    Library access token (if required)
                    <input
                        type="password"
                        data-focus="library:token"
                        autoComplete="off"
                        value={token}
                        onInput={(event) => {
                            setToken(event.currentTarget.value);
                            setSyncChoice(undefined);
                        }}
                    />
                </label>
                <ConnectionPairingControls
                    tv={tv}
                    url={url}
                    currentChoice={currentChoice}
                    syncChoice={syncChoice}
                    setSyncChoice={setSyncChoice}
                    serverMode={serverMode}
                    setPairing={setPairing}
                />
            </form>
            {pairing && (
                <DevicePairingDialog
                    url={pairing.url}
                    close={() => setPairing(undefined)}
                    connect={(device, signal) =>
                        tv.library.connectPaired(device, signal, pairing.choice)
                    }
                />
            )}
            {tv.library.status ? (
                <p role="status">{tv.library.status}</p>
            ) : null}
            {tv.library.error ? <p role="alert">{tv.library.error}</p> : null}
            {saved && (
                <SavedLibraryControls
                    tv={tv}
                    saved={saved}
                    sourceId={sourceId}
                    setSourceId={setSourceId}
                    serverMode={serverMode}
                    syncChoice={
                        same ? (syncChoice ?? currentChoice) : undefined
                    }
                />
            )}
        </section>
    );
}

function ConnectionPairingControls({
    tv,
    url,
    currentChoice,
    syncChoice,
    setSyncChoice,
    serverMode,
    setPairing,
}: {
    tv: TvModel;
    url: string;
    currentChoice?: ProfileSyncChoice;
    syncChoice?: ProfileSyncChoice;
    setSyncChoice: (choice: ProfileSyncChoice) => void;
    serverMode: boolean;
    setPairing: (pairing: { url: string; choice?: ProfileSyncChoice }) => void;
}) {
    return (
        <>
            <ServerProfileSyncChoice
                choice={syncChoice ?? currentChoice}
                change={setSyncChoice}
            />
            <button
                disabled={tv.library.busy || !!tv.playing}
                class="primary"
                data-focus="library:connect"
            >
                {serverMode && syncChoice === 'all'
                    ? 'Connect library and sync profiles'
                    : 'Connect library'}
            </button>
            <CloudflarePairingControl
                tv={tv}
                url={url}
                syncChoice={syncChoice}
            />
            <PairWithPhone
                disabled={!url.trim() || tv.library.busy || !!tv.playing}
                pair={() =>
                    setPairing({
                        url,
                        choice: serverMode ? syncChoice : undefined,
                    })
                }
                label={
                    serverMode && syncChoice === 'all'
                        ? 'Pair with phone and sync profiles'
                        : undefined
                }
            />
        </>
    );
}

function SavedLibraryControls({
    tv,
    saved,
    sourceId,
    setSourceId,
    serverMode,
    syncChoice,
}: {
    tv: TvModel;
    saved: NonNullable<TvModel['data']['library']>;
    sourceId: string;
    setSourceId: (id: string) => void;
    serverMode: boolean;
    syncChoice?: ProfileSyncChoice;
}) {
    return (
        <>
            <p class="muted">
                Last synchronized:{' '}
                {saved.lastSync
                    ? new Date(saved.lastSync).toLocaleString()
                    : 'Not yet synchronized'}
                . Sources refresh on launch, on return and every minute while
                not playing.
            </p>
            <div class="filters">
                <button
                    disabled={tv.library.busy || !!tv.playing}
                    data-focus="library:refresh"
                    onClick={() => void tv.library.refresh()}
                >
                    Refresh library now
                </button>
                <button
                    data-focus="library:disconnect"
                    onClick={() => void tv.library.disconnect()}
                >
                    Disconnect library
                </button>
            </div>
            <p class="muted">
                Manage server sources in the PWA. Disconnecting keeps downloaded
                sources on this TV. Removing a server source removes its linked
                TV entry after refresh; viewing data is retained.
            </p>
            <LocalSourceCopy
                tv={tv}
                sourceId={sourceId}
                setSourceId={setSourceId}
            />
            {serverMode && syncChoice && (
                <button
                    type="button"
                    data-focus="library:personal-apply"
                    disabled={
                        syncChoice === 'all' &&
                        (tv.library.busy || !!tv.playing)
                    }
                    onClick={() => void tv.library.setPersonalSync(syncChoice)}
                >
                    {syncChoice === 'all'
                        ? 'Apply synchronization to all authorized profiles'
                        : 'Keep personal data on this TV'}
                </button>
            )}
            {serverMode && syncChoice === 'all' && (
                <ResumePrefetchSettings tv={tv} />
            )}
            <LibrarySharingSettings tv={tv} />
            <BrowsingSettings tv={tv} />
        </>
    );
}

function CloudflarePairingControl({
    tv,
    url,
    syncChoice,
}: {
    tv: TvModel;
    url: string;
    syncChoice?: ProfileSyncChoice;
}) {
    const [cloudflare, setCloudflare] = useState<{
        url: string;
        choice?: ProfileSyncChoice;
    }>();
    if (
        typeof __TV_SERVER_CLIENT_ENABLED__ === 'undefined' ||
        !__TV_SERVER_CLIENT_ENABLED__
    )
        return null;
    return (
        <>
            <button
                type="button"
                class="primary"
                data-focus="library:cloudflare"
                disabled={!url.trim() || tv.library.busy || !!tv.playing}
                onClick={() => setCloudflare({ url, choice: syncChoice })}
            >
                {syncChoice === 'all'
                    ? 'Cloudflare sign-in and sync profiles (QR code)'
                    : 'Cloudflare sign-in (QR code)'}
            </button>
            {cloudflare && (
                <CloudflarePairingDialog
                    url={cloudflare.url}
                    close={() => setCloudflare(undefined)}
                    connect={(access, signal) =>
                        tv.library.connectAccess(
                            access,
                            signal,
                            cloudflare.choice
                        )
                    }
                />
            )}
        </>
    );
}

function LocalSourceCopy({
    tv,
    sourceId,
    setSourceId,
}: {
    tv: TvModel;
    sourceId: string;
    setSourceId: (id: string) => void;
}) {
    const local = tv.data.sources.filter((s) => !s.libraryId);
    return local.length ? (
        <form
            onSubmit={(event) => {
                event.preventDefault();
                void tv.library.upload(sourceId);
            }}
        >
            <label>
                Local source to copy to server
                <TvSelect
                    label="Local source to copy to server"
                    focusKey="library:source"
                    value={sourceId}
                    options={[
                        { value: '', label: 'Choose a source' },
                        ...local.map((s) => ({
                            value: s.id,
                            label: asName(s.name),
                        })),
                    ]}
                    onChange={setSourceId}
                />
            </label>
            <p class="muted">
                Copies connection details to this server. Existing server
                sources are kept; favorites and history are not uploaded.
            </p>
            <button
                data-focus="library:upload"
                disabled={!sourceId || tv.library.busy || !!tv.playing}
            >
                Copy source to server
            </button>
        </form>
    ) : null;
}

function PairWithPhone({
    disabled,
    pair,
    label = 'Pair with phone',
}: {
    disabled: boolean;
    pair: () => void;
    label?: string;
}) {
    if (!phonePairingAvailable(location.protocol)) return null;
    return (
        <button
            type="button"
            data-focus="library:pair"
            disabled={disabled}
            onClick={pair}
        >
            {label}
        </button>
    );
}
