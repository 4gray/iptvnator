import { useRef, useState } from 'preact/hooks';
import { probeDirect } from '@iptvnator/tv/data-access';
import { TvModel } from './use-tv';
export function DirectAccessProbe({ tv }: { tv: TvModel }) {
    const [result, setResult] = useState<{ catalog: string; media: string }>();
    const [busy, setBusy] = useState(false);
    const running = useRef(false);
    const source = tv.data.sources.find((s) => s.id === tv.data.activeId);
    return (
        <section class="probe">
            <h2>Direct access check</h2>
            <p class="muted">
                This optional check sends one catalog request directly to your
                selected provider from this device, including Xtream login
                details. It checks media HTTP headers separately using the last
                stream address. It does not change how this TV connects.
            </p>
            {/* Busy stays focusable: disabling the focused button drops focus to the page. */}
            <button
                data-focus="settings:direct-probe"
                disabled={!source}
                aria-disabled={busy || undefined}
                aria-busy={busy || undefined}
                onClick={async () => {
                    if (!source || running.current) return;
                    running.current = true;
                    setBusy(true);
                    try {
                        setResult(
                            await probeDirect(
                                source,
                                tv.player.current?.lastPlayback?.sourceId ===
                                    source.id
                                    ? tv.player.current.lastPlayback.url
                                    : undefined
                            )
                        );
                    } finally {
                        running.current = false;
                        setBusy(false);
                    }
                }}
            >
                {busy ? 'Checking…' : 'Test direct access'}
            </button>
            {result ? (
                <div role="status">
                    <p>Catalog: {result.catalog}</p>
                    <p>Media: {result.media}</p>
                </div>
            ) : null}
        </section>
    );
}
