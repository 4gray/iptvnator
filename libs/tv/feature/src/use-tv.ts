import {
    sameLivePlayback,
    usePendingPlayback,
    committedPlayback,
    presentPlayback,
    playbackAllowed,
    playbackFailure,
    retryResolvedPlayback,
    useInitialTvRoute,
} from './tv-playback-intent';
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
import { catalogKind, firstRoute, isSavedView, type View } from './navigation';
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
import { useRef, useState } from 'preact/hooks';
import { cancelConnectionOnBack, useProvider } from './use-provider';
import {
    ownsProfileBack,
    resetConnectionView,
    useConnectionRetry,
} from './connection-ownership';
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
    const { retry, userInitiated, retrySource } = useConnectionRetry();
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
    const sharing = useTvSharing(user, !!playing, route.view === 'home');
    const backend = useBackend(data, storageReady, update);
    const connection = useProvider(data, storageReady, retry, {
        update,
        report: reportConnection,
        owns: user.ownsView,
        userInitiated,
        reset: () => resetConnectionView(stop, setSelected, player),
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
        categorySelection.ready && sharing.backgroundReady,
        user.viewSignal
    );
    function retryConnection(userInitiated = true) {
        recovery.resetReconnect();
        retrySource(userInitiated);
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
        retry: () => retrySource(false),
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
            item = resolved.media ?? item;
            const ownsResolved = () => lane.owns(job) && canPlay(item, signal);
            if (!ownsResolved()) return false;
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
            if (!playing && !(await committedPlayback(ownsResolved)))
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
        if (!ownsProfileBack(session, user.ownsView)) return;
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
        owns: user.ownsView,
        update,
        manualSwitch: connection.manualSwitch,
        selected: () => onSourceSelected(route, navigate),
        clearError,
        setError,
    });
    const saveSource = createSourceSaver({
        owns: user.ownsView,
        backend,
        update,
        setError,
        finished: () => onSourceSaved(retrySource, clearError, navigate),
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
