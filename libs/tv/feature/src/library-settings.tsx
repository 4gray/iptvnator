import { CloudflarePairingDialog } from './cloudflare-pairing-dialog';
import { BrowsingSettings } from './browsing-settings';
import { asName, TvDialog, TvSelect } from '@iptvnator/tv/ui';
import { phonePairingAvailable } from '@iptvnator/tv/util';
import { useLayoutEffect, useState } from 'preact/hooks';
import type { TvModel } from './use-tv';
import { DevicePairingDialog } from './device-pairing-dialog';
import { ServerHistorySettings } from './server-history-settings';
import { ServerActivitySettings } from './server-activity-settings';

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
    const [url, setUrl] = useState(saved?.url ?? '');
    const [token, setToken] = useState(saved?.token ?? '');
    const [pairing, setPairing] = useState<string>();
    const [sourceId, setSourceId] = useState('');
    useLayoutEffect(() => {
        setUrl(saved?.url ?? '');
        setToken(saved?.token ?? '');
    }, [saved?.url, saved?.token]);
    return (
        <section class="source-form" aria-label="Server library">
            <h2>Server library</h2>
            <p class="muted">
                Share sources with your self-hosted PWA. Viewing progress stays
                on this TV.
            </p>
            <form
                onSubmit={(event) => {
                    event.preventDefault();
                    void tv.library.connect(url, token);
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
                        onInput={(event) => setToken(event.currentTarget.value)}
                    />
                </label>
                <button
                    disabled={tv.library.busy || !!tv.playing}
                    class="primary"
                    data-focus="library:connect"
                >
                    Connect library
                </button>
                <CloudflarePairingControl tv={tv} url={url} />
                <PairWithPhone
                    disabled={!url.trim() || tv.library.busy || !!tv.playing}
                    pair={() => setPairing(url)}
                />
            </form>
            {pairing && (
                <DevicePairingDialog
                    url={pairing}
                    close={() => setPairing(undefined)}
                    connect={tv.library.connectPaired}
                />
            )}
            {tv.library.status ? (
                <p role="status">{tv.library.status}</p>
            ) : null}
            {tv.library.error ? <p role="alert">{tv.library.error}</p> : null}
            {saved ? (
                <>
                    <p class="muted">
                        Last synchronized:{' '}
                        {saved.lastSync
                            ? new Date(saved.lastSync).toLocaleString()
                            : 'Not yet synchronized'}
                        . Sources refresh on launch, on return and every minute
                        while not playing.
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
                        Manage server sources in the PWA. Disconnecting keeps
                        downloaded sources on this TV. Removing a server source
                        removes its linked TV entry after refresh; viewing data
                        is retained.
                    </p>
                    <LocalSourceCopy
                        tv={tv}
                        sourceId={sourceId}
                        setSourceId={setSourceId}
                    />
                    <LibrarySharingSettings tv={tv} />
                    <BrowsingSettings tv={tv} />
                </>
            ) : null}
        </section>
    );
}

function CloudflarePairingControl({ tv, url }: { tv: TvModel; url: string }) {
    const [cloudflare, setCloudflare] = useState<string>();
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
                onClick={() => setCloudflare(url)}
            >
                Cloudflare sign-in (QR code)
            </button>
            {cloudflare && (
                <CloudflarePairingDialog
                    url={cloudflare}
                    close={() => setCloudflare(undefined)}
                    connect={tv.library.connectAccess}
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

function LibrarySharingSettings({ tv }: { tv: TvModel }) {
    return (
        <>
            <SharedFavorites tv={tv} />
            <ServerActivitySettings tv={tv} />
            <ServerHistorySettings tv={tv} />
        </>
    );
}

function SharedFavorites({ tv }: { tv: TvModel }) {
    const [askUpload, setAskUpload] = useState(false);
    const sync = tv.favoritesSync;
    return (
        <section aria-label="Shared favorites">
            <h2>Shared favorites</h2>
            <p class="muted">
                {tv.namedProfile
                    ? "Synchronize this profile's favorites with the server library, or keep them on this TV only."
                    : 'Synchronize favorites with the server library, or keep them on this TV only.'}{' '}
                Switching never deletes favorites on this TV.
            </p>
            <TvSelect
                label="Favorites"
                focusKey="favorites:mode"
                value={sync.mode}
                options={[
                    { value: 'local', label: 'This TV only' },
                    { value: 'shared', label: 'Shared with the server' },
                ]}
                onChange={(value) => {
                    if (value === 'shared') {
                        if (sync.shareableCount) setAskUpload(true);
                        else void sync.setShared(true);
                    } else void sync.setShared(false);
                }}
            />
            {sync.mode === 'shared' ? (
                <>
                    <p class="muted">
                        {sync.counts.members} shared
                        {sync.counts.pending
                            ? ` · ${sync.counts.pending} changes pending`
                            : ' · up to date'}
                        {sync.counts.conflicts
                            ? ` · ${sync.counts.conflicts} conflicts`
                            : ''}
                    </p>
                    <div class="filters">
                        <button
                            disabled={sync.busy || !!tv.playing}
                            data-focus="favorites:refresh"
                            onClick={() => void sync.sync()}
                        >
                            Refresh favorites now
                        </button>
                        {sync.shareableCount ? (
                            <button
                                disabled={sync.busy || !!tv.playing}
                                data-focus="favorites:upload"
                                onClick={() => void sync.uploadLocal()}
                            >
                                Upload TV favorites
                            </button>
                        ) : null}
                    </div>
                </>
            ) : null}
            {sync.mode === 'shared'
                ? sync.conflicts.map(([key, entry]) => (
                      <div key={key} class="filters">
                          <span>
                              {asName(entry.media?.title) || 'Favorite'} changed
                              on another device.
                          </span>
                          <button
                              disabled={sync.busy}
                              onClick={() => void sync.resolve(key, false)}
                          >
                              Use server choice
                          </button>
                          <button
                              disabled={sync.busy}
                              onClick={() => void sync.resolve(key, true)}
                          >
                              Keep TV choice
                          </button>
                      </div>
                  ))
                : null}
            {sync.status ? <p role="status">{sync.status}</p> : null}
            {sync.error ? <p role="alert">{sync.error}</p> : null}
            {askUpload ? (
                <TvDialog
                    title="Share favorites from this TV?"
                    close={() => setAskUpload(false)}
                >
                    <p>
                        {sync.shareableCount} favorites on this TV can be shared
                        with the server. Items already on the server are
                        skipped. Nothing is deleted from this TV.
                    </p>
                    <div class="tv-card-options" role="group">
                        <button
                            class="primary"
                            data-dialog-initial
                            onClick={() => {
                                setAskUpload(false);
                                void sync.setShared(true, true);
                            }}
                        >
                            Upload TV favorites
                        </button>
                        <button
                            onClick={() => {
                                setAskUpload(false);
                                void sync.setShared(true);
                            }}
                        >
                            Keep on this TV only
                        </button>
                    </div>
                </TvDialog>
            ) : null}
        </section>
    );
}

function PairWithPhone({
    disabled,
    pair,
}: {
    disabled: boolean;
    pair: () => void;
}) {
    if (!phonePairingAvailable(location.protocol)) return null;
    return (
        <button
            type="button"
            data-focus="library:pair"
            disabled={disabled}
            onClick={pair}
        >
            Pair with phone
        </button>
    );
}
