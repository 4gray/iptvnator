import { TvSelect } from '@iptvnator/tv/ui';
import type { TvModel } from './use-tv';

export function ServerHistorySettings({ tv }: { tv: TvModel }) {
    const history = tv.historySync;
    return (
        <section aria-label="Server recently viewed">
            <h2>Server recently viewed</h2>
            <p class="muted">
                Show recently viewed movies, series and channels from this
                profile's linked Xtream sources in History. No TV history is
                uploaded or deleted. Viewing progress is a separate setting.
            </p>
            <TvSelect
                label="Recently viewed"
                disabled={history.setting}
                focusKey="history:mode"
                value={history.enabled ? 'server' : 'local'}
                options={[
                    { value: 'local', label: 'This TV only' },
                    { value: 'server', label: 'Read from server' },
                ]}
                onChange={(value) =>
                    void history.setEnabled(value === 'server')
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
            {history.status ? <p role="status">{history.status}</p> : null}
            {history.error ? <p role="alert">{history.error}</p> : null}
        </section>
    );
}
