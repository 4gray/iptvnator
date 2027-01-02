import { useRef, useState } from 'preact/hooks';
import { storedMediaPoster } from '@iptvnator/tv/data-access';
import {
    ResumeCard,
    TvDialog,
    restoreFocus,
    tvDisplayTitle,
    asName,
} from '@iptvnator/tv/ui';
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

export interface ViewingCardActions {
    play: (item: Media, origin?: NavigationOrigin) => void;
    open: (item: Media, origin?: NavigationOrigin) => void;
    leave: () => void;
    pendingItemId?: string;
}

/** One cover owns the focus origin for all of its menu actions. */
export function ViewingCard({
    tv,
    progress,
    actions,
    date,
    poster,
    onArtworkFailure,
    historyOnly = false,
    serverHistory = false,
    focusKey = progress.item.id,
}: {
    tv: TvModel;
    progress: Progress;
    actions: ViewingCardActions;
    date?: number;
    poster?: string;
    onArtworkFailure?: (src: string) => void;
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
    const playLabel = viewingActionLabel(progress, next);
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
                sourceName={asName(source?.name) ?? 'Source unavailable'}
                onArtworkFailure={onArtworkFailure}
                poster={
                    poster ??
                    storedMediaPoster(item, source, [
                        ...tv.home,
                        ...tv.favoriteItems(),
                    ])
                }
                open={() => {
                    if (actions.pendingItemId === item.id) return;
                    actions.leave();
                    origin.current = navigationOrigin(focusKey);
                    setMenu(true);
                }}
            />
            {menu ? (
                <TvDialog
                    title={tvDisplayTitle(mediaTitle(item))}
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
                        {serverHistory && !item.activityPreviewKey ? (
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
                        !item.activityPreviewKey &&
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
                    origin={origin.current}
                    close={() => setRemove(false)}
                />
            ) : null}
        </>
    );
}

function viewingActionLabel(progress: Progress, next: boolean) {
    const { item } = progress;
    return item.kind === 'series'
        ? 'Details'
        : item.kind === 'live'
          ? 'Watch live'
          : next
            ? 'Next episode'
            : watchLabel(progress);
}

function RemoveServerHistory({
    tv,
    item,
    origin,
    close,
}: {
    tv: TvModel;
    item: Media;
    origin: NavigationOrigin;
    close: () => void;
}) {
    const restore = (onlyIfLost = false) => {
        restoreFocus(origin.focus, 'nav:history', origin.scroll, () => {
            const history = document.querySelector(
                '[data-focus="nav:history"][aria-current="page"]'
            );
            return (
                tv.ownsView() &&
                !!history &&
                !history.closest('[hidden]') &&
                !document.querySelector('[data-tv-modal]') &&
                (!onlyIfLost || document.activeElement === document.body)
            );
        });
    };
    const cancel = () => {
        close();
        restore();
    };
    return (
        <TvDialog title="Remove from server history?" close={cancel}>
            <p>
                Remove {tvDisplayTitle(mediaTitle(item))} from this profile's
                server history? This TV's local history and viewing progress
                remain.
            </p>
            <div class="tv-card-options">
                <button data-dialog-initial onClick={cancel}>
                    Cancel
                </button>
                <button
                    onClick={async () => {
                        cancel();
                        await tv.historySync.command('remove', item);
                        // A remote-only card can disappear after the server
                        // refresh. Recover only lost focus, not a new choice.
                        restore(true);
                    }}
                >
                    Remove from server history
                </button>
            </div>
        </TvDialog>
    );
}
