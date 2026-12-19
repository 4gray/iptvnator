import { AndroidPlayerMenuActions } from './android-player-menu-actions';
import { AndroidPlayerMenuComponent } from './android-player-menu.component';
import { AndroidTvExternalPlayback } from './android-tv-external-playback';
import { AndroidTvPlayback } from './android-tv-playback';
import type { FreshLivePlaybackResolver } from './android-native-playback-request';
import { AudioDecodeNoticeDirective } from './audio-decode-notice.directive';
import { SecondStreamFloatingDirective } from '../second-stream/second-stream-floating.directive';
import { SecondStreamComponent } from '../second-stream/second-stream.component';
import { WebPlayerActivity } from './web-player-activity';
import { TranslatePipe } from '@ngx-translate/core';
import { PLAYBACK_ACTIVITY_EVENTS } from '@iptvnator/services/activity-events';
import {
    Component,
    ElementRef,
    Injector,
    OnDestroy,
    ViewEncapsulation,
    computed,
    effect,
    inject,
    input,
    output,
    signal,
    untracked,
    viewChild,
    ChangeDetectionStrategy,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
    type PlaybackDiagnosticCode,
    type PlaybackFallbackRequest,
} from '@iptvnator/playback/util';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { PlaybackHistoryGate } from '@iptvnator/playback/data-access';
import {
    VideoPlayer,
    type Channel,
    type RecordingStartMetadata,
    type RecordingStoppedEvent,
    type ResolvedPortalPlayback,
    type VodSourceDescriptor,
} from '@iptvnator/shared/interfaces';
import { ArtPlayerComponent } from '../art-player/art-player.component';
import { EmbeddedMpvPlayerComponent } from '../embedded-mpv-player/embedded-mpv-player.component';
import { FullscreenChannelPanelComponent } from '../fullscreen-channel-panel/fullscreen-channel-panel.component';
import { HtmlVideoPlayerComponent } from '../html-video-player/html-video-player.component';
import { PlaybackDiagnosticPanelComponent } from '../playback-diagnostic-panel/playback-diagnostic-panel.component';
import { PlaybackHistoryConfirmation } from '../playback-history/playback-history-confirmation';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';
import {
    type PlayerMediaTitle,
    PlayerUpNextItem,
    type PlayerTimelineSegment,
    WEB_PLAYER_SHARED_CONTROLS,
} from '../player-controls';
import type { SeriesPlaybackNavigation } from '../portal-inline-player/series-playback-navigation';
import { VjsPlayerComponent } from '../vjs-player/vjs-player.component';
import type { VideoPlayerOptions } from '../vjs-player/vjs-player.types';
import { ElectronStreamHeadersService } from './electron-stream-headers.service';
import { ExternalPlaybackRecoveryCoordinator } from './external-playback-recovery-coordinator';
import { PlaybackRecoverySession } from './playback-recovery-session';
import { WebPlayerApplicationHandoffCoordinator } from './web-player-application-handoff';
import { bindWebPlayerApplication } from './web-player-application-effect';
import { createWebPlayerApplicationOwnership } from './web-player-application-ownership';
import { createWebPlayerApplicationState } from './web-player-application-state';
import { WebPlayerPlaybackEvents } from './web-player-playback-events';
import { resolveWebPlayerMediaTitle } from './web-player-playback-state';
import { createChannelPanelAvailability } from './web-player-channel-panel-state';
import { WebPlayerLiveAutoFormat } from './web-player-live-auto-format';
import { WebPlayerSourceSniff } from './web-player-source-sniff';
import { WebPlayerRecoveryController } from './web-player-recovery-controller';
import { WebPlayerRecoveryActions } from './web-player-recovery-actions';
import { isPlaybackExternallyTransferable } from './web-player-recovery-policy';
import { WebPlayerSavedEngine } from './web-player-saved-engine';
import { provideWebPlayerView } from './web-player-view.providers';
import { WebPlayerEmbeddedMpvMove } from './web-player-embedded-mpv-move';

@Component({
    selector: 'app-web-player-view',
    templateUrl: './web-player-view.component.html',
    styleUrls: ['./web-player-view.component.scss'],
    host: {
        class: 'web-player-view',
        '[attr.data-tv-inline-recovery]': 'androidPlayback.isShell || null',
    },
    imports: [
        AudioDecodeNoticeDirective,
        SecondStreamComponent,
        SecondStreamFloatingDirective,
        TranslatePipe,
        ArtPlayerComponent,
        EmbeddedMpvPlayerComponent,
        FullscreenChannelPanelComponent,
        HtmlVideoPlayerComponent,
        MatButtonModule,
        AndroidPlayerMenuComponent,
        PlaybackDiagnosticPanelComponent,
        VjsPlayerComponent,
    ],
    providers: provideWebPlayerView(() => inject(WebPlayerViewComponent)),
    changeDetection: ChangeDetectionStrategy.OnPush,
    encapsulation: ViewEncapsulation.None,
})
export class WebPlayerViewComponent implements OnDestroy {
    /**
     * DOM fullscreen owner handed to every rendered player. Applications are
     * remounted per token (`@for ... track application.token` below), and
     * the Fullscreen API exits the moment its element leaves the document,
     * so a fullscreen owned by the player shell would end with every
     * episode, channel, or alternative-source switch. This host element
     * spans all applications of one mount: fullscreen entered on episode 1
     * is still in place when episode 2's engine mounts, and the fresh
     * controls pick it up through `ControlsFullscreen.sync()`. It is also
     * the stage the fullscreen channel panel tracks, so the panel sits inside
     * the fullscreen element and survives the same remounts.
     */
    readonly fullscreenSurface: HTMLElement = inject(ElementRef<HTMLElement>)
        .nativeElement;
    private readonly embeddedMpvPlayer =
        viewChild<EmbeddedMpvPlayerComponent>('embeddedMpvPlayer');
    readonly channelPanelAvailable = createChannelPanelAvailability(
        () => this.renderedApplications().some((app) => app.embeddedMpv),
        () => this.embeddedMpvPlayer()?.support() ?? null
    );
    private readonly controlsInjector = inject(Injector);
    get sharedControls(): boolean {
        return this.controlsInjector.get(WEB_PLAYER_SHARED_CONTROLS);
    }

    protected readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly externalPlayback = inject(PORTAL_EXTERNAL_PLAYBACK, {
        optional: true,
    });
    private readonly recoverySession = new PlaybackRecoverySession();
    private readonly historyGate = inject(PlaybackHistoryGate);
    private readonly externalRecovery = new ExternalPlaybackRecoveryCoordinator(
        this.externalPlayback,
        // "Open in MPV/VLC" after an inline failure is still this session's
        // view; the app-wide session confirmation carries only the URL.
        (session) =>
            this.historyGate.confirm({
                sessionKey: this.playbackSessionKey(),
                streamUrls: [session.streamUrl],
            })
    );
    private readonly applicationHandoff =
        new WebPlayerApplicationHandoffCoordinator(
            inject(ElectronStreamHeadersService),
            this.recoverySession
        );

    readonly streamUrl = input.required<string>();
    readonly playbackSessionKey = input.required<string>();
    readonly title = input('');
    readonly playback = input<ResolvedPortalPlayback | null>(null);
    readonly resolveFreshLivePlayback = input<FreshLivePlaybackResolver | null>(
        null
    );
    readonly startTime = input(0);
    readonly volume = input(1);
    readonly playerOverride = input<VideoPlayer | null>(null);
    readonly seriesNavigation = input<SeriesPlaybackNavigation | null>(null);
    readonly mediaTitle = input<PlayerMediaTitle | null>(null);
    /** Next episode for the shared controls' "Up next" card; series hosts only. */
    readonly upNext = input<PlayerUpNextItem | null>(null);
    /** Catch-up programmes drawn as track segments; null draws one. */
    readonly timelineSegments = input<readonly PlayerTimelineSegment[] | null>(
        null
    );
    readonly alternativeSources = input<VodSourceDescriptor[]>([]);
    /** Channel/EPG snapshot for the embedded-MPV recording tracker. */
    readonly recordingMetadata = input<RecordingStartMetadata | null>(null);

    readonly timeUpdate = output<PlayerTimeUpdate>();
    readonly externalFallbackRequested = output<PlaybackFallbackRequest>();
    readonly alternativeSourceRequested = output<string>();
    readonly sourceCheckRequested = output<string>();
    readonly playbackFailed = output<PlaybackDiagnosticCode>();
    readonly playbackStarted = output<ResolvedPortalPlayback>();
    readonly playbackEnded = output<void>();
    /**
     * The engine this view is playing with, on start and on every change.
     * It can differ from the saved setting for one session (move to Embedded
     * MPV, recovery engine), and hosts lay their own chrome out around it.
     */
    readonly selectedPlayerChange = output<VideoPlayer>();
    readonly previousEpisodeRequested = output<void>();
    readonly nextEpisodeRequested = output<void>();
    /** Re-emitted embedded-MPV clean recording stop (stop enrichment). */
    readonly recordingStopped = output<RecordingStoppedEvent>();

    readonly embeddedMpvLiveSubtitlesOff = signal(false);
    readonly showCaptions = computed(
        () => this.settingsStore.showCaptions?.() ?? false
    );
    readonly reloadToken = signal(0);
    readonly externalRecoveryState = this.externalRecovery.states;
    readonly externalRecoveryPending = this.externalRecovery.pending;
    readonly recoveryPending = computed(
        () =>
            this.recoverySession.switchPending() ||
            this.externalRecoveryPending()
    );
    readonly activeBinding = this.recoverySession.activeBinding;

    /**
     * Source handed to the rendered engine. Signals, not plain fields: in
     * Electron the handoff lands in the stream-header IPC promise, after the
     * change-detection pass that mounted the application, and this view sits
     * under OnPush hosts (`PortalInlinePlayerComponent`) — a plain field set
     * there was only rendered when something else happened to dirty the
     * subtree, which used to be the fullscreen exit on every episode switch.
     */
    readonly channel = signal<Channel | undefined>(undefined);
    readonly vjsOptions = signal<VideoPlayerOptions | undefined>(undefined);

    private readonly savedEngine = new WebPlayerSavedEngine({
        preference: (): VideoPlayer =>
            // Read lazily: the move is created after the engine it steers.
            this.embeddedMpvMove.selected() ??
            this.playerOverride() ??
            this.settingsStore.player?.() ??
            VideoPlayer.VideoJs,
        temporary: this.recoverySession.temporaryPlayerOverride,
        playback: this.playback,
        sessionKey: this.playbackSessionKey,
        needsFreshLink: (playback) =>
            this.androidPlayback.needsFreshLink(playback),
        readyToResolve: () =>
            !this.androidPlayback.refreshingWeb() &&
            !this.androidPlayback.linkFailed() &&
            this.resolveFreshLivePlayback()?.available() === true,
        renew: () => this.recoveryActions.refreshWebLink(),
    });
    readonly selectedPlayer = this.savedEngine.selected;
    private readonly liveAutoFormat = new WebPlayerLiveAutoFormat({
        playback: this.playback,
        sessionKey: this.playbackSessionKey,
        player: this.selectedPlayer,
        intent: this.reloadToken,
        autoEnabled: () =>
            (this.settingsStore.streamFormat?.() ?? 'auto') === 'auto',
        injector: inject(Injector),
    });
    private readonly sourceSniff = new WebPlayerSourceSniff({
        upstream: this.liveAutoFormat,
        sessionKey: this.playbackSessionKey,
        player: this.selectedPlayer,
        intent: this.reloadToken,
    });
    readonly recoveryActions: WebPlayerRecoveryActions =
        new WebPlayerRecoveryActions({
            formats: this.sourceSniff,
            currentPlayback: () => this.resolvedPlayback(),
            sessionKey: this.playbackSessionKey,
            surface: this.fullscreenSurface,
            android: () => this.androidPlayback,
            recovery: () => this.recovery,
            session: this.recoverySession,
            requestedSavedEngine: this.savedEngine.requested,
            applySavedEngine: this.savedEngine.applyRequested,
            ownsBinding: (binding) =>
                this.applicationHandoff.owns(
                    binding,
                    this.playbackApplicationToken()
                ),
            reload: () => this.reloadToken.update((value) => value + 1),
        });
    private readonly applicationState = createWebPlayerApplicationState({
        playback: this.recoveryActions.webPlayback,
        streamUrl: this.streamUrl,
        title: this.title,
        startTime: this.startTime,
        selectedPlayer: this.selectedPlayer,
        reloadToken: this.reloadToken,
    });
    readonly resolvedPlayback = this.applicationState.playback;
    readonly resolvedIsLive = this.applicationState.isLive;
    readonly embeddedMpvMove: WebPlayerEmbeddedMpvMove =
        new WebPlayerEmbeddedMpvMove({
            playback: this.resolvedPlayback,
            isLive: this.resolvedIsLive,
            player: this.selectedPlayer,
            playerOverride: this.playerOverride,
            sessionKey: this.playbackSessionKey,
            recovery: this.recoverySession,
            settings: this.settingsStore,
        });
    readonly androidPlayback = new AndroidTvPlayback(
        this.playbackSessionKey,
        this.applicationState.token,
        this.volume,
        (seconds, confirm) =>
            this.playbackEvents.androidStarted(seconds, confirm),
        (update, replayTime) =>
            this.playbackEvents.androidPosition(update, replayTime),
        () => this.playbackEvents.end(this.resolvedIsLive()),
        () => this.reloadToken.update((value) => value + 1),
        (sessionId) => this.activity.waitForBegin(sessionId),
        {
            resolver: this.resolveFreshLivePlayback,
            returnToWeb: this.recoveryActions.returnToWeb,
        }
    );
    readonly playbackSourceRevisionToken = this.applicationState.sourceRevision;
    readonly playbackApplicationToken = this.applicationState.token;
    private readonly historyTarget = () => ({
        sessionKey: this.playbackSessionKey(),
        streamUrls: [this.streamUrl(), this.playback()?.streamUrl],
    });

    /** Commits deferred "recently viewed" writes once this stream plays. */
    private readonly historyConfirmation = new PlaybackHistoryConfirmation({
        gate: this.historyGate,
        target: this.historyTarget,
        sourceRevision: () => this.playbackSourceRevisionToken(),
    });
    readonly playbackExternallyTransferable = computed(() =>
        isPlaybackExternallyTransferable(this.resolvedPlayback())
    );
    private readonly recovery = new WebPlayerRecoveryController({
        recoverySession: this.recoverySession,
        externalRecovery: this.externalRecovery,
        applicationHandoff: this.applicationHandoff,
        playbackSessionKey: this.playbackSessionKey,
        playback: this.recoveryActions.webPlayback,
        streamUrl: this.streamUrl,
        startTime: this.startTime,
        selectedPlayer: this.selectedPlayer,
        reloadToken: this.reloadToken,
        playbackApplicationToken: this.playbackApplicationToken,
        embeddedSession: () => this.embeddedMpvPlayer()?.session(),
        resolvedPlayback: this.resolvedPlayback,
        resolvedIsLive: this.resolvedIsLive,
        playbackExternallyTransferable: this.playbackExternallyTransferable,
        alternativeSourceCount: () => this.alternativeSources().length,
        managedExternalPlayersAvailable: () =>
            this.runtime.supportsManagedExternalPlayers,
        tryFormatRecovery: this.sourceSniff.recover,
        emitPlaybackFailed: (code) => this.playbackFailed.emit(code),
        emitExternalFallbackRequested: (request) =>
            this.externalFallbackRequested.emit(request),
    });
    readonly playbackDiagnostic = this.recovery.playbackDiagnostic;
    readonly hasStartedPlayback = this.recovery.hasStartedPlayback;
    readonly visiblePlaybackDiagnostic =
        this.recovery.visiblePlaybackDiagnostic;
    readonly androidExternal = new AndroidTvExternalPlayback(
        this.resolvedPlayback
    );
    readonly recommendations = this.recovery.recommendations;
    readonly effectiveStartTime = computed(() =>
        this.recoverySession.resumeStartTime(
            this.startTime(),
            this.resolvedIsLive()
        )
    );
    readonly playbackInteractionEnabled = computed(
        () => this.visiblePlaybackDiagnostic() === null
    );
    readonly resolvedMediaTitle = computed(() =>
        resolveWebPlayerMediaTitle(this.mediaTitle(), this.resolvedPlayback())
    );
    readonly recordingFolder = computed(
        () => this.settingsStore.recordingFolder?.() ?? ''
    );
    readonly androidMenu = new AndroidPlayerMenuActions({
        native: this.androidPlayback,
        external: this.androidExternal,
        playback: this.resolvedPlayback,
        live: this.resolvedIsLive,
        startTime: this.effectiveStartTime,
        captions: this.showCaptions,
        surface: this.fullscreenSurface,
    });
    private readonly ownership = createWebPlayerApplicationOwnership({
        sourceRevision: this.playbackSourceRevisionToken,
        token: this.playbackApplicationToken,
        binding: this.activeBinding,
        selectedPlayer: this.selectedPlayer,
        isLive: this.resolvedIsLive,
        renderable: () => !this.sourceSniff.busy(),
        suspended: this.androidPlayback.suspended,
        handoff: this.applicationHandoff,
    });
    readonly renderedApplications = this.ownership.rendered;

    private readonly activity = new WebPlayerActivity(
        inject(PLAYBACK_ACTIVITY_EVENTS, { optional: true })
    );

    private readonly playbackEvents = new WebPlayerPlaybackEvents({
        recovery: this.recovery,
        recoverySession: this.recoverySession,
        activity: this.activity,
        history: this.historyConfirmation,
        owns: this.ownership.owns,
        playback: this.playback,
        resolvedPlayback: this.resolvedPlayback,
        isLive: this.resolvedIsLive,
        startTime: this.startTime,
        token: this.playbackApplicationToken,
        timeUpdate: this.timeUpdate,
        started: this.playbackStarted,
        ended: this.playbackEnded,
    });
    readonly handleTimeUpdate = this.playbackEvents.webPosition;
    readonly handleActivityEnded = this.playbackEvents.webEnded;

    constructor() {
        effect(() => this.activity.begin(this.playback()));
        effect(() => this.selectedPlayerChange.emit(this.selectedPlayer()));
        effect(() => {
            const session = this.externalPlayback?.activeSession() ?? null;
            untracked(() => this.externalRecovery.observe(session));
        });
        bindWebPlayerApplication({
            recovery: this.recovery,
            session: this.recoverySession,
            handoff: this.applicationHandoff,
            pending: this.sourceSniff.busy,
            application: this.applicationState,
            player: this.selectedPlayer,
            reloadToken: this.reloadToken,
            channel: this.channel,
            vjsOptions: this.vjsOptions,
        });
    }

    ngOnDestroy(): void {
        this.activity.flush();
        this.liveAutoFormat.destroy();
        this.externalRecovery.destroy();
        this.applicationHandoff.destroy();
    }

    readonly handlePlaybackIssue = this.recoveryActions.handlePlaybackIssue;
    readonly handlePlaybackStarted = this.recoveryActions.handlePlaybackStarted;
    readonly requestRecommendedPlayer =
        this.recoveryActions.requestRecommendedPlayer;
    readonly retryPlayback = this.recoveryActions.retryPlayback;

    readonly retryFailedPlayback = () =>
        this.recovery.retryFailedPlayback(this.embeddedMpvPlayer(), () =>
            this.retryPlayback()
        );
}
