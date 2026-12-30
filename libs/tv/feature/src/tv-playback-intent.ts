import { firstRoute, isSavedView, type Route } from './navigation';
import { useRouteHistory, type NavigationOrigin } from './use-route-history';
import {
    usePlaybackOrigin,
    type FailedPlayback,
    type ResolutionRetry,
} from './use-playback-origin';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Media } from '@iptvnator/tv/util';
import { restoreFocus } from '@iptvnator/tv/ui';

export function sameLivePlayback(
    item: Media,
    playing: Media | undefined,
    forceRestart: boolean
) {
    return !forceRestart && playing?.id === item.id && item.kind === 'live';
}

/** Prevent duplicates without blocking a distinct, deliberately selected title. */
export function usePendingPlayback() {
    const active = useRef<Media>();
    const [opening, setOpening] = useState<string>();
    const cancel = () => {
        active.current = undefined;
        setOpening(undefined);
    };
    return {
        opening,
        accepts: (item: Media, restart: boolean, canPlay: () => boolean) =>
            canPlay() &&
            (restart ||
                active.current?.id !== item.id ||
                active.current.sourceId !== item.sourceId),
        begin: (item: Media) => {
            const pending = { ...item };
            active.current = pending;
            setOpening(item.id);
            return pending;
        },
        finish: (pending: Media) => {
            if (active.current === pending) cancel();
        },
        cancel,
    };
}

/** First reveal only: an already visible native element starts the next item synchronously.
 * Publishing a new episode ID retires the previous sequence activation on render. */
export async function committedPlayback(owns: () => boolean) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    return owns();
}

export function presentPlayback(p: {
    item: Media;
    category: string;
    origin: NavigationOrigin;
    route: Route;
    playerOrigin: ReturnType<typeof usePlaybackOrigin>;
    setPlaying: (item: Media) => void;
    setSelected: (item: Media) => void;
    setFullscreen: (value: boolean) => void;
    visit: ReturnType<typeof useRouteHistory>['visit'];
    playingCategory: { current: string };
}) {
    p.playerOrigin.remember(p.origin);
    p.setPlaying(p.item);
    if (p.item.kind === 'live') {
        p.playingCategory.current = p.category;
        if (isSavedView(p.route.view)) {
            p.setSelected(p.item);
            p.visit(
                { ...firstRoute(), view: 'live', kind: 'live' },
                p.item.id,
                p.origin
            );
        }
    }
    if (p.item.kind !== 'live' || isSavedView(p.route.view)) {
        p.setFullscreen(true);
        restoreFocus('player-toggle');
    }
}

export function playbackAllowed(
    item: Media,
    ready: number,
    sourceId: string,
    owns: () => boolean,
    signal?: AbortSignal
) {
    return owns() && !!ready && item.sourceId === sourceId && !signal?.aborted;
}

export function playbackFailure(
    item: Media,
    category: string,
    origin: NavigationOrigin
): FailedPlayback {
    return { item, category, origin };
}

export function retryResolvedPlayback(
    failed: FailedPlayback | undefined,
    playing: Media | undefined,
    player: { stop: () => void } | undefined,
    category: string,
    origin: NavigationOrigin,
    play: (
        item: Media,
        category: string,
        origin: NavigationOrigin,
        signal?: AbortSignal,
        retry?: ResolutionRetry,
        forceRestart?: boolean
    ) => Promise<boolean>
) {
    const item = failed?.item ?? playing;
    if (!failed && playing) player?.stop();
    if (item)
        void play(
            item,
            failed?.category ?? category,
            failed?.origin ?? origin,
            undefined,
            undefined,
            true
        );
}

export function useInitialTvRoute(
    storageReady: boolean,
    hasSources: boolean,
    setRoute: (route: ReturnType<typeof firstRoute>) => void
) {
    useEffect(() => {
        if (!storageReady) return;
        if (!hasSources) {
            setRoute({ ...firstRoute(), view: 'sources' });
            restoreFocus('nav:sources');
        } else restoreFocus('nav:home');
    }, [storageReady]);
}
