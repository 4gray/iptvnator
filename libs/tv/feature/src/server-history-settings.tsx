import { asName, TvDialog, TvSelect } from '@iptvnator/tv/ui';
import { useState } from 'preact/hooks';
import type { Source } from '@iptvnator/tv/util';
import type { TvModel } from './use-tv';

export function ServerHistorySettings({ tv }: { tv: TvModel }) {
    const history = tv.historySync;
    const [clear, setClear] = useState<Source>();
    return (
        <section aria-label="Server recently viewed">
            <h2>Server recently viewed</h2>
            <p class="muted">
                Read recently viewed movies, series and channels from this
                profile's linked Xtream sources. Share with server also sends
                newly confirmed playback. Existing TV history is never uploaded.
                Viewing progress remains separate.
            </p>
            <TvSelect
                label="Recently viewed"
                disabled={history.setting}
                focusKey="history:mode"
                value={history.mode}
                options={[
                    { value: 'local', label: 'This TV only' },
                    { value: 'server', label: 'Read from server' },
                    { value: 'write', label: 'Share with server' },
                ]}
                onChange={(value) =>
                    void history.setMode(
                        value === 'write'
                            ? 'write'
                            : value === 'server'
                              ? 'server'
                              : 'local'
                    )
                }
            />
            {history.enabled ? (
                <button
                    disabled={history.busy || history.setting || !!tv.playing}
                    data-focus="history:refresh"
                    onClick={() => void history.refresh()}
                >
                    Refresh recently viewed
                </button>
            ) : null}
            {history.mode === 'write' ? (
                <section aria-label="Outgoing recently viewed">
                    <p role="status">
                        {history.outgoing.status === 'offline'
                            ? 'Server unavailable. Saved history changes will retry.'
                            : history.outgoing.status === 'local-only'
                              ? 'This viewing change stays on this TV only.'
                              : history.outgoing.pending
                                ? `${history.outgoing.pending} history changes pending`
                                : 'History sharing enabled'}
                    </p>
                    <p class="muted">
                        Removing or clearing server history keeps this TV's
                        saved history and viewing progress. Changing mode stops
                        older pending changes.
                    </p>
                    {history.serverSources.map((source) => (
                        <button
                            key={source.id}
                            disabled={history.busy || !!tv.playing}
                            onClick={() => setClear(source)}
                        >
                            Clear server history: {asName(source.name)}
                        </button>
                    ))}
                </section>
            ) : null}
            {history.status ? <p role="status">{history.status}</p> : null}
            {history.error ? <p role="alert">{history.error}</p> : null}
            {clear ? (
                <TvDialog
                    title="Clear server history?"
                    close={() => setClear(undefined)}
                >
                    <p>
                        Clear recently viewed for {asName(clear.name)} on this
                        profile across devices? The TV's local history and
                        viewing progress remain.
                    </p>
                    <div class="tv-card-options">
                        <button
                            data-dialog-initial
                            onClick={() => setClear(undefined)}
                        >
                            Cancel
                        </button>
                        <button
                            onClick={() => {
                                const source = clear;
                                setClear(undefined);
                                void history.command('clear', source.id);
                            }}
                        >
                            Clear server history
                        </button>
                    </div>
                </TvDialog>
            ) : null}
        </section>
    );
}
