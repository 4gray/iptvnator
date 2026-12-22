import { useRef, useState } from 'preact/hooks';
import { storedMediaPoster } from '@iptvnator/tv/data-access';
import { ResumeCard, TvDialog, restoreFocus } from '@iptvnator/tv/ui';
import {
    mediaTitle,
    watchLabel,
    watchState,
    type Media,
    type Progress,
} from '@iptvnator/tv/util';
import { navigationOrigin, type NavigationOrigin } from './use-route-history';
import type { TvModel } from './use-tv';
import { WatchedButton } from './watched-button';

/** One cover owns the focus origin for all of its menu actions. */
export function ViewingCard({
    tv,
    progress,
    actions,
    date,
    historyOnly = false,
    serverHistory = false,
    focusKey = progress.item.id,
}: {
    tv: TvModel;
    progress: Progress;
    actions: {
        play: (item: Media, origin?: NavigationOrigin) => void;
        open: (item: Media, origin?: NavigationOrigin) => void;
        leave: () => void;
    };
    date?: number;
    historyOnly?: boolean;
    serverHistory?: boolean;
    focusKey?: string;
}) {
    const [menu, setMenu] = useState(false);
    const [remove, setRemove] = useState(false);
    const origin = useRef<NavigationOrigin>({ focus: focusKey, scroll: 0 });
    const { item } = progress;
    const source = tv.data.sources.find((s) => s.id === item.sourceId);
    const close = () => setMenu(false);
    const next =
        date === undefined &&
        item.kind === 'episode' &&
        watchState(progress) === 'unwatched';
    const playLabel =
        item.kind === 'series'
            ? 'Details'
            : item.kind === 'live'
              ? 'Watch live'
              : next
                ? 'Next episode'
                : watchLabel(progress);
    return (
        <>
            <ResumeCard
                progress={progress}
                date={date}
                next={next}
                statusLabel={
                    historyOnly ? 'Recently viewed on server' : undefined
                }
                focusKey={focusKey}
                sourceName={source?.name ?? 'Source unavailable'}
                poster={storedMediaPoster(item, source, [
                    ...tv.home,
                    ...tv.favoriteItems(),
                ])}
                open={() => {
                    actions.leave();
                    origin.current = navigationOrigin(focusKey);
                    setMenu(true);
                }}
            />
            {menu ? (
                <TvDialog
                    title={mediaTitle(item)}
                    close={close}
                    className="tv-card-menu"
                >
                    <div
                        class="tv-card-options"
                        role="group"
                        aria-label="Title actions"
                    >
                        <button
                            class="primary"
                            data-dialog-initial
                            onClick={() => {
                                close();
                                if (item.kind === 'series')
                                    actions.open(item, origin.current);
                                else actions.play(item, origin.current);
                            }}
                        >
                            {playLabel}
                        </button>
                        {item.kind !== 'live' && item.kind !== 'series' ? (
                            <button
                                onClick={() => {
                                    close();
                                    actions.open(item, origin.current);
                                }}
                            >
                                Details
                            </button>
                        ) : null}
                        {serverHistory ? (
                            <button
                                onClick={() => {
                                    close();
                                    setRemove(true);
                                }}
                            >
                                Remove from server history
                            </button>
                        ) : null}
                        {!historyOnly &&
                        (item.kind === 'movie' || item.kind === 'episode') ? (
                            <WatchedButton
                                tv={tv}
                                progress={progress}
                                returnFocus={focusKey}
                                beforeChange={() => {
                                    close();
                                    actions.leave();
                                }}
                                removed={() =>
                                    restoreFocus(
                                        focusKey,
                                        'hero-resume',
                                        origin.current.scroll
                                    )
                                }
                            />
                        ) : null}
                    </div>
                </TvDialog>
            ) : null}
            {remove ? (
                <RemoveServerHistory
                    tv={tv}
                    item={item}
                    close={() => setRemove(false)}
                />
            ) : null}
        </>
    );
}

function RemoveServerHistory({
    tv,
    item,
    close,
}: {
    tv: TvModel;
    item: Media;
    close: () => void;
}) {
    return (
        <TvDialog title="Remove from server history?" close={close}>
            <p>
                Remove {mediaTitle(item)} from this profile's server history?
                This TV's local history and viewing progress remain.
            </p>
            <div class="tv-card-options">
                <button data-dialog-initial onClick={close}>
                    Cancel
                </button>
                <button
                    onClick={() => {
                        close();
                        void tv.historySync.command('remove', item);
                    }}
                >
                    Remove from server history
                </button>
            </div>
        </TvDialog>
    );
}
