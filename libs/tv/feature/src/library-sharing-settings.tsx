import { useState } from 'preact/hooks';
import { asName, TvDialog, TvSelect } from '@iptvnator/tv/ui';
import type { TvModel } from './use-tv';
import { ServerHistorySettings } from './server-history-settings';
import { ServerActivitySettings } from './server-activity-settings';

export function LibrarySharingSettings({ tv }: { tv: TvModel }) {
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
