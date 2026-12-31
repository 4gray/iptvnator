import { asName } from '@iptvnator/tv/ui';
import { isBackKey } from '@iptvnator/tv/util';
import { backspaceEdits, imeOwnsKey } from '@iptvnator/tv/ui';
import { LiveChannels } from './live-channels';
import { useLiveBrowse } from './use-live-browse';
import { useEffect, useRef, useState } from 'preact/hooks';
import { TvModel } from './use-tv';
const clock = (time: number) =>
    new Date(time).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
    });
function Programme({ program }: { program: TvModel['epg'][number] }) {
    const now = Date.now();
    const onAir = program.start <= now && program.end > now;
    return (
        <div class={`programme${onAir ? ' is-now' : ''}`}>
            <time>{clock(program.start)}</time>
            <div>
                <strong>{asName(program.title)}</strong>
                <small>{onAir ? 'Now playing' : clock(program.end)}</small>
                {onAir ? (
                    <span class="programme-progress" aria-hidden="true">
                        <i
                            style={{
                                width: `${Math.round(((now - program.start) / (program.end - program.start)) * 100)}%`,
                            }}
                        />
                    </span>
                ) : null}
            </div>
        </div>
    );
}
export function Live({
    tv,
    browse,
    overlayOpen,
    openGuide,
    openGrid,
}: {
    tv: TvModel;
    browse: ReturnType<typeof useLiveBrowse>;
    overlayOpen: boolean;
    openGuide: () => void;
    openGrid: () => void;
}) {
    const guide = useRef<HTMLDivElement>(null);
    // The on-air row and its progress follow the clock without other renders.
    const [, tick] = useState(0);
    useEffect(() => {
        const timer = setInterval(() => tick((n) => n + 1), 30000);
        return () => clearInterval(timer);
    }, []);
    useEffect(() => {
        if (guide.current) guide.current.scrollTop = 0;
    }, [tv.selected?.id]);
    const selected = tv.selected;
    return (
        <div
            class="live-layout"
            onKeyDown={(event) => {
                if (
                    !tv.fullscreen &&
                    isBackKey(event) &&
                    !backspaceEdits(event) &&
                    !imeOwnsKey(event) &&
                    !(event.target as HTMLElement).closest('.category-pane')
                ) {
                    event.preventDefault();
                    event.stopPropagation();
                    browse.back();
                }
            }}
        >
            {!overlayOpen ? <LiveChannels tv={tv} browse={browse} /> : <div />}
            <section class="live-information">
                <div class="preview-placeholder">
                    {tv.playing ? (
                        <button
                            class="preview-open"
                            data-focus="live-fullscreen"
                            onClick={() => {
                                if (tv.playing) void tv.play(tv.playing);
                            }}
                            aria-label="Open fullscreen"
                        >
                            Fullscreen ↗
                        </button>
                    ) : (
                        <span>Select a channel to start preview</span>
                    )}
                </div>
                <div class="section-title">
                    <h2>{asName(selected?.title) ?? 'Programme guide'}</h2>
                    <p class="muted source-name">
                        {asName(
                            tv.data.sources.find(
                                (source) => source.id === selected?.sourceId
                            )?.name
                        )}
                    </p>
                    <div class="actions">
                        <button data-focus="live-grid-guide" onClick={openGrid}>
                            TV Guide
                        </button>
                        <button
                            data-focus="live-expand-guide"
                            onClick={openGuide}
                            disabled={!selected}
                        >
                            Expand guide ↗
                        </button>
                        {selected ? (
                            <button
                                aria-label="Favorite channel"
                                onClick={() => tv.favorite(selected)}
                            >
                                {tv.isFavorite(selected)
                                    ? '♥ Saved'
                                    : '♡ Save channel'}
                            </button>
                        ) : null}
                    </div>
                </div>
                <div
                    class="programme-list"
                    ref={guide}
                    tabIndex={0}
                    data-tv-scroll
                    data-focus="live-guide"
                    role="region"
                    aria-label="Programme guide"
                    onKeyDown={(event) => {
                        const pane = event.currentTarget;
                        const down =
                            event.key === 'ArrowDown' || event.keyCode === 40;
                        const up =
                            event.key === 'ArrowUp' || event.keyCode === 38;
                        if (down || (up && pane.scrollTop > 0)) {
                            event.preventDefault();
                            event.stopPropagation();
                            pane.scrollTop += down ? 100 : -100;
                        }
                    }}
                >
                    {tv.data.epg ? (
                        <>
                            {tv.epg.slice(0, 12).map((p) => (
                                <Programme program={p} />
                            ))}
                            {!tv.epg.length ? (
                                <p class="muted" role="status">
                                    {!selected
                                        ? 'Select a channel to view its programme.'
                                        : tv.epgLoading
                                          ? 'Loading programme information...'
                                          : tv.epgError ||
                                            'No programme information supplied.'}
                                </p>
                            ) : null}
                        </>
                    ) : null}
                </div>
            </section>
        </div>
    );
}
