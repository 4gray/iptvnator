import { TvSelect } from '@iptvnator/tv/ui';
import type { TvModel } from './use-tv';

export function ServerActivitySettings({ tv }: { tv: TvModel }) {
    const activity = tv.activitySync;
    return (
        <section aria-label="Server viewing progress">
            <h2>Server viewing progress</h2>
            <p class="muted">
                Receive this profile's resume positions and watched status for
                linked Xtream sources. Playback on this TV is still saved
                locally and is not uploaded.
            </p>
            <TvSelect
                label="Viewing progress"
                disabled={activity.setting}
                focusKey="activity:mode"
                value={activity.enabled ? 'server' : 'local'}
                options={[
                    { value: 'local', label: 'This TV only' },
                    { value: 'server', label: 'Read from server' },
                ]}
                onChange={(value) =>
                    void activity.setEnabled(value === 'server')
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
            {activity.status ? <p role="status">{activity.status}</p> : null}
            {activity.error ? <p role="alert">{activity.error}</p> : null}
        </section>
    );
}
