import { useSourceActions } from './use-source-actions';
import { usePlayerPlaylist } from './use-player-playlist';
import { HomeSourceStatus } from './home-source-status';
import { ProgressSaveNotice } from './progress-save-notice';
import { LiveOverlay, useLiveOverlay } from './live-overlay';
import { useLiveBrowse } from './use-live-browse';
import { useVodSequence } from './use-vod-sequence';
import { useHomeFeature } from './use-home-feature';
import { useArtworkPresentation } from './use-home-artwork';
import { PageHeader } from './page-header';
import { Favorites } from './favorites';
import { History } from './history';
import { playerNeedsAttention, usePlayerControls } from './player-controls';
import { useEffect, useRef } from 'preact/hooks';
import { useTv } from './use-tv';
import { MainRail } from './main-rail';
import { Sources } from './forms';
import { Settings } from './settings';
import type { TvBuildInfo } from './about';
import type { SettingsMemory } from './settings-navigation';
import { Home, CatalogScreen } from './screens';
import { Detail } from './detail';
import { useDetailSeason } from './use-detail-season';
import { Live } from './live';
import { Backdrop, pointerMoved } from '@iptvnator/tv/ui';
import { useSeriesContext } from './use-series-context';
import { useSeriesDetails } from './use-series-details';
import { NativePlayerView } from './native-player-view';
import { useTvRemote } from './use-tv-remote';
import { useBackendUnavailable } from './use-backend-unavailable';
import { ConnectionAlerts } from './connection-alerts';
import { PersonPage } from './person-page';
import type { FilmographyMemory } from './use-filmography-search';
import type { ProfileSession } from './profile-session';
export function TvApp({
    buildInfo,
    session,
}: {
    buildInfo: TvBuildInfo;
    session: ProfileSession;
}) {
    const personMemory = useRef<FilmographyMemory>(new WeakMap());
    const settingsMemory = useRef(createSettingsMemory());
    const video = useRef<HTMLVideoElement>(null);
    const tv = useTv(video, session);
    const backendUnavailable = useBackendUnavailable({
        enabled: tv.connectionEnabled,
        connecting: tv.connecting,
        backendConnected: tv.backend.connected,
        providerReady: tv.ready > 0,
        server: tv.data.backend,
        retry: tv.retryConnection,
    });
    const detailSeason = useDetailSeason(tv.route);
    const seriesDetails = useSeriesDetails(tv);
    const homeActions = useSourceActions(tv, seriesDetails);
    const back = () => {
        homeActions.leave();
        tv.back();
    };
    useTvRemote({
        back,
        stop: () => {
            homeActions.leave();
            tv.stop();
        },
        fullscreen: tv.fullscreen,
        player: tv.player.current,
        restore: tv.restorePlaybackFocus,
        startOver: tv.startOver,
    });
    useSeriesContext(tv);
    const browse = useLiveBrowse(tv);
    const overlay = useLiveOverlay(tv, browse);
    const playlist = usePlayerPlaylist(tv, browse);
    useEffect(() => {
        const position = () => {
            const rect = document
                .querySelector('.preview-placeholder')
                ?.getBoundingClientRect();
            const frame = document.querySelector<HTMLElement>(
                '.native-player.preview'
            );
            if (rect && frame)
                Object.assign(frame.style, {
                    left: `${rect.left}px`,
                    top: `${rect.top}px`,
                    width: `${rect.width}px`,
                    height: `${rect.height}px`,
                });
        };
        position();
        window.addEventListener('resize', position);
        document.addEventListener('scroll', position, true);
        return () => {
            window.removeEventListener('resize', position);
            document.removeEventListener('scroll', position, true);
        };
    });
    const r = tv.route;
    const vod = useVodSequence(tv);
    const feature = useHomeFeature(tv, vod.lists, vod.revision);
    const {
        artworkCache,
        homeArtwork,
        cinematic,
        metadata,
        featured,
        display,
    } = useArtworkPresentation(tv, feature);
    const controls = usePlayerControls(
        tv.fullscreen,
        !!overlay.panel || !tv.player.current?.canAutoHideControls,
        playerNeedsAttention(tv, vod, homeActions, seriesDetails),
        !!tv.player.current?.hasVerifiedPictureMotion
    );
    const openSources = () => {
        homeActions.leave();
        tv.navigate('sources');
    };
    return (
        <div class={`tv-app ${tv.data.layout}`} onMouseMove={pointerMoved}>
            <MainRail
                current={r.view}
                profile={profileNav(session)}
                hidden={tv.fullscreen || !tv.storageReady}
                open={(view) => {
                    homeActions.leave();
                    tv.navigate(view);
                }}
            />
            <main
                hidden={tv.fullscreen || !tv.storageReady}
                {...sourcePageProps(r.view, cinematic, tv)}
            >
                {cinematic ? <Backdrop item={featured} /> : null}
                <PageHeader tv={tv} cancelOpening={homeActions.leave} />
                <HomeSourceStatus actions={homeActions} />
                {r.view !== 'detail' && (
                    <TitleMetadataNotice metadata={metadata} />
                )}
                <ConnectionAlerts
                    backendError={backendUnavailable.error}
                    retryBackend={backendUnavailable.tryAgain}
                    openBackendSources={openSources}
                    error={tv.error}
                    retryError={tv.errorRetry}
                    retryErrorLabel={tv.errorRetryLabel}
                    dismissError={() => tv.setError('')}
                    editSources={openSources}
                />
                {!tv.fullscreen ? (
                    <ProgressSaveNotice
                        notice={tv.progressSaveNotice}
                        focusFallback={`nav:${r.view}`}
                    />
                ) : null}
                {tv.reconnectStatus ? (
                    <p role="status">{tv.reconnectStatus}</p>
                ) : null}
                {r.view === 'home' ? (
                    <Home
                        tv={display}
                        feature={{ ...feature, item: metadata.item }}
                        artwork={homeArtwork}
                        actions={homeActions}
                        detailsBusy={seriesDetails.busy || homeActions.pending}
                    />
                ) : r.view === 'sources' ? (
                    <Sources tv={tv} />
                ) : r.view === 'settings' ? (
                    <Settings
                        tv={tv}
                        memory={settingsMemory.current}
                        buildInfo={buildInfo}
                        cancelOpening={homeActions.leave}
                    />
                ) : r.view === 'live' ? (
                    <Live
                        key={tv.data.activeId}
                        tv={tv}
                        browse={browse}
                        overlayOpen={overlay.panel === 'channels'}
                        openGuide={overlay.openGuide}
                        openGrid={overlay.openGrid}
                    />
                ) : r.view === 'favorites' ? (
                    <Favorites
                        tv={tv}
                        actions={homeActions}
                        artworkCache={artworkCache}
                    />
                ) : r.view === 'history' ? (
                    <History
                        tv={tv}
                        actions={homeActions}
                        artworkCache={artworkCache}
                    />
                ) : r.view === 'person' ? (
                    <PersonPage
                        key={`${tv.data.activeId}:${r.person?.tmdbId}`}
                        tv={tv}
                        client={metadata.client}
                        memory={personMemory.current}
                    />
                ) : r.view === 'detail' ? (
                    <>
                        <Detail
                            key={r.item?.id}
                            tv={display}
                            metadataClient={metadata.client}
                            metadataLoading={metadata.loading}
                            season={detailSeason.season}
                            selectSeason={detailSeason.select}
                        />
                        <TitleMetadataNotice metadata={metadata} />
                        <TitleLoading busy={tv.busy} />
                    </>
                ) : (
                    <CatalogScreen tv={tv} />
                )}
            </main>
            <NativePlayerView
                tv={tv}
                video={video}
                controls={controls}
                overlay={overlay}
                seriesDetails={seriesDetails}
                vod={vod}
                back={back}
                openPlaylist={() => {
                    homeActions.leave();
                    playlist.open();
                }}
                previousChannel={{
                    pending: homeActions.pending,
                    play: () =>
                        tv.previousChannel &&
                        homeActions.previous(tv.previousChannel),
                }}
            />
            <LiveOverlay tv={tv} browse={browse} overlay={overlay} />
        </div>
    );
}

function sourcePageProps(
    view: string,
    cinematic: boolean,
    tv: { busy: boolean; catalogRetaining: boolean }
) {
    const loading = view !== 'detail' && tv.busy && !tv.catalogRetaining;
    return { class: pageClass(view, cinematic, loading), 'aria-busy': loading };
}

function pageClass(view: string, cinematic: boolean, loading: boolean) {
    const suffix = loading ? ' loading' : '';
    if (cinematic) return `cinematic-page ${view}-page${suffix}`;
    if (view === 'settings' || view === 'live') return `${view}-page${suffix}`;
    return ['movies', 'series', 'search'].includes(view)
        ? 'catalogue-page' + suffix
        : suffix;
}

function createSettingsMemory(): SettingsMemory {
    return {
        category: 'connection',
        controls: {},
        scroll: {},
    };
}

function profileNav(session: ProfileSession) {
    const profile =
        session.repo.current?.activeProfile ??
        session.profiles?.profiles.find((item) => item.id === 'default');
    return session.canChoose
        ? {
              name: session.profileName,
              colour: profile?.colour,
              emoji: profile?.emoji,
              open: session.openPicker,
          }
        : undefined;
}

function TitleMetadataNotice({
    metadata,
}: {
    metadata: { failed: boolean; retry: () => void };
}) {
    return metadata.failed ? (
        <div class="metadata-notice" role="status">
            TMDB is unavailable. Showing provider information.{' '}
            <button onClick={metadata.retry}>Retry metadata</button>
        </div>
    ) : null;
}
function TitleLoading({ busy }: { busy: boolean }) {
    return busy ? (
        <div class="loading" role="status">
            Loading title information.
        </div>
    ) : null;
}
