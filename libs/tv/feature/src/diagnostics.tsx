import type { TvModel } from './use-tv';
import { useDiagnostics } from './use-diagnostics';

const MODE_NAMES = {
    server: 'Home server',
    device: 'This TV’s service',
    direct: 'Directly from this TV',
};

/** Settings › Diagnostics: what the TV did recently, readable on the screen itself. */
export function Diagnostics({ tv }: { tv: TvModel }) {
    const diagnostics = useDiagnostics(tv.data);
    const active = tv.data.sources.find((s) => s.id === tv.data.activeId);
    const facts = [
        ['Connection', MODE_NAMES[diagnostics.mode]],
        ['Active source', active ? active.provider.toUpperCase() : 'None'],
        ['Network', navigator.onLine === false ? 'Offline' : 'Online'],
        ['Saved data', diagnostics.storage],
        ['App memory', diagnostics.memory],
    ];
    return (
        <section class="diagnostics" aria-label="Activity log">
            <h2>Activity log</h2>
            <p class="muted">
                What this TV did recently, newest first. It stays after the app
                closes, and never records addresses, sign-in details or source
                names.
            </p>
            <dl class="diagnostics-facts">
                {facts.map(([label, value]) => (
                    <div class="about-row">
                        <dt>{label}</dt>
                        <dd>{value}</dd>
                    </div>
                ))}
            </dl>
            <div class="diagnostics-actions">
                <button data-focus="log-refresh" onClick={diagnostics.refresh}>
                    Refresh
                </button>
                <button data-focus="log-clear" onClick={diagnostics.clear}>
                    Clear log
                </button>
            </div>
            {diagnostics.serviceNote ? (
                <p class="muted" role="status">
                    {diagnostics.serviceNote}
                </p>
            ) : null}
            {diagnostics.entries.length ? (
                <ol class="log-entries" aria-label="Log entries">
                    {diagnostics.entries.map((entry) => (
                        <li class={`log-entry log-${entry.level}`}>
                            <span class="log-time">
                                {diagnostics.logTime(entry.at)}
                            </span>
                            <span class="log-area">
                                {entry.level === 'info'
                                    ? entry.area
                                    : `${entry.area} · ${entry.level}`}
                            </span>
                            <span class="log-text">{entry.text}</span>
                        </li>
                    ))}
                </ol>
            ) : (
                <p class="muted">No events yet.</p>
            )}
        </section>
    );
}
