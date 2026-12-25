import { asName, TvSelect } from '@iptvnator/tv/ui';
import type { TvModel } from './use-tv';

export function ServerActivitySettings({ tv }: { tv: TvModel }) {
    const activity = tv.activitySync;
    return (
        <section aria-label="Server viewing progress">
            <h2>Server viewing progress</h2>
            <p class="muted">
                Read resume and watched status for this profile's linked Xtream
                sources. Choose Share with server to also send confirmed
                playback, Mark watched and Reset progress. Mark unwatched stays
                on this TV.
            </p>
            <TvSelect
                label="Viewing progress"
                disabled={activity.setting}
                focusKey="activity:mode"
                value={activity.mode}
                options={[
                    { value: 'local', label: 'This TV only' },
                    { value: 'server', label: 'Read from server' },
                    { value: 'write', label: 'Share with server' },
                ]}
                onChange={(value) =>
                    void activity.setMode(
                        value === 'write'
                            ? 'write'
                            : value === 'server'
                              ? 'server'
                              : 'local'
                    )
                }
            />
            {activity.enabled ? (
                <button
                    disabled={activity.busy || activity.setting || !!tv.playing}
                    data-focus="activity:refresh"
                    onClick={() => void activity.refresh()}
                >
                    Refresh viewing progress
                </button>
            ) : null}
            {activity.mode === 'write' ? (
                <OutgoingActivity activity={activity} />
            ) : null}
            {activity.status ? <p role="status">{activity.status}</p> : null}
            {activity.error ? <p role="alert">{activity.error}</p> : null}
        </section>
    );
}

function OutgoingActivity({ activity }: { activity: TvModel['activitySync'] }) {
    const sync = activity.outgoing;
    const label = {
        ready: 'Viewing progress shared',
        pending: 'Viewing progress changes pending',
        offline: 'Server unavailable. Saved changes will retry.',
        conflict: 'Viewing progress changed on another device.',
        incompatible: 'Server viewing progress unavailable.',
        'local-only': 'This viewing change remains on this TV only.',
    };
    return (
        <section aria-label="Outgoing viewing progress">
            <p role="status">
                {sync.status
                    ? label[sync.status]
                    : 'Waiting for server viewing progress'}
            </p>
            {sync.pending ? (
                <p class="muted">
                    {sync.pending} pending changes. Changing viewing progress
                    mode stops these older server changes; local progress
                    remains.
                </p>
            ) : null}
            {sync.conflicts.map((conflict) => (
                <div class="filters" key={JSON.stringify(conflict.address)}>
                    <span>{asName(conflict.title) || 'Viewing progress'}</span>
                    <button onClick={() => void sync.resolve(conflict, false)}>
                        Keep server copy (TV retained)
                    </button>
                    <button onClick={() => void sync.resolve(conflict, true)}>
                        Send TV choice
                    </button>
                </div>
            ))}
        </section>
    );
}
