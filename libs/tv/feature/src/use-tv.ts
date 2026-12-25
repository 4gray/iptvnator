import {
    createSourceSaver,
    createSourceSwitcher,
    onSourceSelected,
    onSourceSaved,
    resetSourceNavigation,
} from './source-selection';
import { useNotice, connectionNotice } from './use-notice';
import { useReconnect } from './use-reconnect';
import { useLibrary } from './use-library';
import { useTvSharing } from './use-tv-sharing';
import { useBackend } from './use-backend';
import {
    catalogKind,
    firstRoute,
    isSavedView,
    type View,
    type Route,
} from './navigation';
import { useRouteHistory, type NavigationOrigin } from './use-route-history';
import {
    resolutionFailure,
    usePlaybackOrigin,
    type FailedPlayback,
    type ResolutionRetry,
} from './use-playback-origin';
import { useUserData } from './user-data';
import { useProfilePlayback, type ProfileSession } from './profile-session';
import { createStartOver } from './profile-view-actions';
import { useContent } from './use-content';
import { useViewCategorySelection } from './use-view-category-selection';
import { useEffect, useRef, useState } from 'preact/hooks';
import { cancelConnectionOnBack, useProvider } from './use-provider';
import { useSourceNavigation } from './use-source-navigation';
import { LatestRequest, Media } from '@iptvnator/tv/util';
import { focusKey, platformBack, restoreFocus } from '@iptvnator/tv/ui';
export function useTv(
    video: { current: HTMLVideoElement | null },
    session: ProfileSession
) {
    const [route, setRoute] = useState(firstRoute);
    const { error, errorRetry, errorRetryLabel, setError, clearError } =
        useNotice();
    const [connectionFailed, setConnectionFailed] = useState(false);
    const reportConnection = connectionNotice(
        { setError, clearError },
        setConnectionFailed,
        retryConnection
    );
    const [retry, setRetry] = useState(0);
    const [selected, setSelected] = useState<Media>();
    const [playing, setPlaying] = useState<Media>();
    const [fullscreen, setFullscreen] = useState(false);
    const [replayRequest, setReplayRequest] = useState<AbortSignal>();
    const [, tick] = useState(0);
    const playback = useRef(new LatestRequest());
    const intent = usePendingPlayback();
    useProfilePlayback(session.view, playback.current, stop);
    const failedResolution = useRef<FailedPlayback>();
    const { stack, visit } = useRouteHistory(
        route,
        setRoute,
        session.view.owns
    );
    const playerOrigin = usePlaybackOrigin();
    const playingCategory = useRef('');
    const pendingFocus = useRef('');
    const pendingScroll = useRef<number>();
    const user = useUserData(
        session,
        video,
        (message) => setError(message, retryPlayback, 'Retry playback'),
        () => tick((t) => t + 1),
        { setError, clearError },
        () => !failedResolution.current && clearError('Retry playback')
    );
    const { data, storageReady, repo, player, update } = user;
    useSourceNavigation(data.activeId, route, setRoute, () =>
        resetSourceNavigation(stack, pendingFocus, pendingScroll)
    );
    const library = useLibrary(data, storageReady, !!playing, update);
    const sharing = useTvSharing(user, !!playing);
    const backend = useBackend(data, storageReady, update);
    const connection = useProvider(data, storageReady, retry, {
        update,
        report: reportConnection,
        reset: () => {
            stop();
            setSelected(undefined);
            player.current?.clearDiagnostic();
        },
    });
    const { provider, ready, providerFailed, busy, connectionKey, enabled } =
        connection;
    const categorySelection = useViewCategorySelection(
        data,
        repo.current?.activeProfile?.scope,
        connectionKey,
        session.view.owns,
        !!playing,
        route,
        setRoute,
        { setError, clearError }
    );
    const content = useContent(
        route,
        provider,
        ready,
        selected,
        setSelected,
        data.epg,
        reportConnection,
        pendingFocus,
        data.activeId,
        pendingScroll,
        data.catalogSort,
        categorySelection.projections,
        categorySelection.key,
        categorySelection.ready,
        user.viewSignal
    );
    function retryConnection() {
        recovery.resetReconnect();
        setRetry((n) => n + 1);
    }
    useInitialTvRoute(storageReady, data.sources.length > 0, setRoute);
    const recovery = useReconnect({
        key: connectionKey,
        enabled,
        failed: connectionFailed,
        busy,
        loading: content.busy,
        playing: !!playing || !!intent.opening,
        ready,
        retry: () => setRetry((n) => n + 1),
    });
    function cancelPlayback() {
        playback.current.cancel();
        intent.cancel();
        clearError('Retry start over');
    }
    function stop() {
        clearError('Retry playback');
        failedResolution.current = undefined;
        cancelPlayback();
        player.current?.stop();
        setPlaying(undefined);
        setFullscreen(false);
    }
    function navigate(view: View) {
        if (!user.ownsView()) return;
        if (view === 'live' && playing?.kind === 'live') cancelPlayback();
        else stop();
        stack.current = [];
        pendingFocus.current = '';
        setRoute({
            ...firstRoute(),
            view,
            kind: catalogKind(view),
        });
        restoreFocus(`nav:${view}`, '', 0);
    }
    function open(item: Media, origin?: NavigationOrigin) {
        if (!user.ownsView()) return;
        if (item.sourceId !== data.activeId) return;
        cancelPlayback();
        if (item.kind === 'live') {
            if (route.view !== 'live') {
                setRoute({ ...firstRoute(), view: 'live', kind: 'live' });
            }
            setSelected(item);
            void play(item);
            return;
        }
        visit({ ...route, view: 'detail', item }, 'detail-play', origin);
        setSelected(item);
    }
    function openPerson(person: { tmdbId: number; name: string }) {
        if (!user.ownsView()) return;
        cancelPlayback();
        if (
            !data.activeId ||
            !Number.isInteger(person.tmdbId) ||
            person.tmdbId <= 0
        )
            return;
        visit(
            {
                ...route,
                view: 'person',
                person: { ...person, sourceId: data.activeId },
            },
            'person-back'
        );
    }
    const ownsPlayback = () =>
        user.ownsView() && !session.view.playbackGate.blocked;
    const canPlay = (item: Media, signal?: AbortSignal) =>
        playbackAllowed(item, ready, data.activeId, ownsPlayback, signal);
    async function play(
        item: Media,
        category = route.category,
        origin: string | NavigationOrigin = focusKey(),
        signal?: AbortSignal,
        retryResolution?: ResolutionRetry,
        forceRestart = false
    ) {
        if (!intent.accepts(item, forceRestart, () => canPlay(item, signal)))
            return false;
        const originAtStart = playerOrigin.at(origin);
        cancelPlayback();
        failedResolution.current = undefined;
        if (sameLivePlayback(item, playing, forceRestart)) {
            if (!fullscreen) {
                playerOrigin.remember(originAtStart);
                setFullscreen(true);
                restoreFocus('player-toggle');
            }
            return true;
        }
        player.current?.cancelPendingStart();
        const lane = playback.current;
        const job = lane.start();
        const pending = intent.begin(item);
        const revision = repo.current!.data.positions[item.id]?.revision ?? 0;
        const cancel = () => lane.owns(job) && lane.cancel();
        signal?.addEventListener('abort', cancel);
        setError('');
        try {
            const resolved = await provider.current!.resolve(item, job.signal);
            if (!lane.owns(job)) return false;
            item = resolved.media ?? item;
            presentPlayback({
                item,
                category,
                origin: originAtStart,
                route,
                playerOrigin,
                setPlaying,
                setSelected,
                setFullscreen,
                visit,
                playingCategory,
            });
            if (
                !playing &&
                !(await committedPlayback(
                    () => lane.owns(job) && canPlay(item, signal)
                ))
            )
                return false;
            await player.current!.play(
                item,
                resolved,
                sharing.resume(item.id),
                revision,
                sharing.playback(item, user.playback)
            );
            return lane.owns(job);
        } catch {
            if (lane.owns(job)) {
                failedResolution.current = playbackFailure(
                    item,
                    category,
                    originAtStart
                );
                setError(
                    ...resolutionFailure(
                        forceRestart && playing?.id === item.id,
                        { retry: retryPlayback, ...retryResolution }
                    )
                );
            }
            return false;
        } finally {
            intent.finish(pending);
            signal?.removeEventListener('abort', cancel);
        }
    }
    function retryPlayback() {
        if (!ready || !ownsPlayback()) return;
        retryResolvedPlayback(
            failedResolution.current,
            playing,
            player.current,
            playingCategory.current,
            playerOrigin.current,
            play
        );
    }
    const startOver = createStartOver({
        owns: ownsPlayback,
        lane: playback.current,
        origin: () =>
            fullscreen ? playerOrigin.current : playerOrigin.capture(),
        save: (item) => user.saveWatch(item, 'reset'),
        play: (item, origin) => play(item, route.category, origin),
        setPending: setReplayRequest,
        setError,
    });
    function back() {
        if (cancelConnectionOnBack(backend, connection, route.view, fullscreen))
            return;
        if (fullscreen) {
            const savedLive =
                playing?.kind === 'live' &&
                isSavedView(
                    stack.current[stack.current.length - 1]?.route.view
                );
            setFullscreen(false);
            if (playing?.kind !== 'live' || savedLive) stop();
            if (!savedLive) {
                playerOrigin.restore();
                return;
            }
        }
        cancelPlayback();
        const previous = stack.current.pop();
        if (previous || route.view !== 'home') content.cancelBrowse();
        if (previous) {
            if (route.view === 'live' && isSavedView(previous.route.view))
                stop();
            pendingFocus.current = previous.focus;
            pendingScroll.current = previous.scroll;
            setSelected(previous.route.item);
            setRoute(previous.route);
        } else if (route.view !== 'home') navigate('home');
        else platformBack();
    }
    const switchSource = createSourceSwitcher({
        stop,
        update,
        selected: () => onSourceSelected(route, navigate),
        clearError,
        setError,
    });
    const saveSource = createSourceSaver({
        owns: user.ownsView,
        backend,
        update,
        setError,
        finished: () =>
            onSourceSaved(() => setRetry((n) => n + 1), clearError, navigate),
    });
    return {
        ...user,
        library,
        categorySelection,
        ...sharing,
        guideClient: ready ? provider.current : undefined,
        retryPlayback,
        retryConnection,
        playbackOrigin: playerOrigin.current,
        restorePlaybackFocus: playerOrigin.restore,
        restoreKey: pendingFocus.current,
        restoreScroll: pendingScroll.current,
        backend,
        route,
        setRoute,
        error,
        errorRetry,
        errorRetryLabel,
        reconnectStatus: recovery.reconnectStatus,
        setError,
        clearError,
        ready,
        providerFailed,
        ...content,
        busy: busy || content.busy,
        connecting: busy,
        connectionEnabled: enabled,
        selected,
        setSelected,
        playing,
        playingCategory: playingCategory.current,
        fullscreen,
        setFullscreen,
        navigate,
        open,
        openPerson,
        play,
        startOver,
        opening: intent.opening,
        replayPending: !!replayRequest && !replayRequest.aborted,
        back,
        stop,
        saveSource,
        switchSource,
        playbackRequest: playback.current.signal,
    };
}
export type TvModel = ReturnType<typeof useTv>;

function sameLivePlayback(
    item: Media,
    playing: Media | undefined,
    forceRestart: boolean
) {
    return !forceRestart && playing?.id === item.id && item.kind === 'live';
}
/** Prevent duplicates without blocking a distinct, deliberately selected title. */
function usePendingPlayback() {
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
async function committedPlayback(owns: () => boolean) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    return owns();
}
function presentPlayback(p: {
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

function playbackAllowed(
    item: Media,
    ready: number,
    sourceId: string,
    owns: () => boolean,
    signal?: AbortSignal
) {
    return owns() && !!ready && item.sourceId === sourceId && !signal?.aborted;
}
function playbackFailure(
    item: Media,
    category: string,
    origin: NavigationOrigin
): FailedPlayback {
    return { item, category, origin };
}

function retryResolvedPlayback(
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

function useInitialTvRoute(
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
