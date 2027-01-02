import { connectEmbeddedMpvSourceSearch } from './embedded-mpv-source-search';
import {
    PlayerVideoFitStore,
    type VideoFitMode,
} from '@iptvnator/services/player-video-fit';
import {
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    OnDestroy,
    computed,
    effect,
    inject,
    input,
    model,
    output,
    signal,
    untracked,
    viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { injectTranslationTick } from '@iptvnator/services/translation-tick';
import {
    EmbeddedMpvAudioTrack,
    RecordingStartMetadata,
    RecordingStoppedEvent,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { sameTimelineSegments } from '../player-controls/chapter-timeline-segments';
import { PlayerControlsComponent } from '../player-controls/player-controls.component';
import { providePlayerSeriesKey } from '../player-controls/series-track-choice';
import {
    type PictureAdjustmentChange,
    PlayerPictureSettingsComponent,
} from '../player-controls/player-picture-settings.component';
import type {
    PlayerMediaTitle,
    PlayerUpNextItem,
    PlayerTimelineSegment,
} from '../player-controls/player-controls.model';
import type { SeriesPlaybackNavigation } from '../portal-inline-player/series-playback-navigation';
import type {
    MultiviewLayout,
    MultiviewSlot,
} from '../second-stream/second-stream-open-stream';
import {
    embeddedMpvTimelineSegments,
    injectEmbeddedMpvSkipSegments,
} from './embedded-mpv-chapter-segments';
import { EmbeddedMpvControlsAdapter } from './embedded-mpv-controls.adapter';
import {
    embeddedMpvErrorLabel,
    embeddedMpvHttpStatus,
} from './embedded-mpv-controls-status';
import { EmbeddedMpvDockPanelComponent } from './embedded-mpv-dock-panel.component';
import {
    EmbeddedMpvDockLayout,
    EmbeddedMpvOverflowAction,
} from './embedded-mpv-dock-layout';
import { EmbeddedMpvDockPanelState } from './embedded-mpv-dock-panels';
import { EmbeddedMpvDockSubtitleActions } from './embedded-mpv-dock-subtitle-actions';
import { embeddedMpvTimeUpdate } from './embedded-mpv-finite-source';
import { EmbeddedMpvLegacyInteractions } from './embedded-mpv-legacy-interactions';
import { EmbeddedMpvOverlayVisibilityService } from './embedded-mpv-overlay-visibility.service';
import { EmbeddedMpvRecoveryActionsComponent } from './embedded-mpv-recovery-actions.component';
import { EmbeddedMpvSessionController } from './embedded-mpv-session-controller';
import { EmbeddedMpvShortcuts } from './embedded-mpv-shortcuts';
import {
    EmbeddedMpvFeedback,
    EmbeddedMpvMenuState,
} from './embedded-mpv-ui-state';
import {
    ASPECT_PRESETS,
    HIDDEN_BOUNDS,
    SPEED_PRESETS,
    aspectLabel,
    audioTrackLabel,
    formatTime,
    measureBounds,
    measureOverlaidBounds,
    persistVolume,
    readStoredVolume,
    speedLabel,
    subtitleTrackLabel,
    volumeIcon,
} from './embedded-mpv-format.utils';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';

const RECORDING_MESSAGE_DISMISS_DELAY_MS = 5000;

@Component({
    selector: 'app-embedded-mpv-player',
    templateUrl: './embedded-mpv-player.component.html',
    styleUrl: './embedded-mpv-player.component.scss',
    imports: [
        EmbeddedMpvDockPanelComponent,
        EmbeddedMpvRecoveryActionsComponent,
        MatButtonModule,
        MatIconModule,
        MatProgressSpinnerModule,
        MatTooltipModule,
        PlayerControlsComponent,
        PlayerPictureSettingsComponent,
        TranslatePipe,
    ],
    providers: [
        EmbeddedMpvControlsAdapter,
        EmbeddedMpvSessionController,
        providePlayerSeriesKey(
            () => inject(EmbeddedMpvPlayerComponent).playback
        ),
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'embedded-mpv-player-host',
    },
})
export class EmbeddedMpvPlayerComponent implements OnDestroy {
    readonly playback = input.required<ResolvedPortalPlayback>();
    readonly showControls = input(true);
    readonly sharedVolumeController = input<EmbeddedMpvSessionController>();
    readonly inactiveSurfaceClicked = output<void>();
    readonly multiviewSlot = input<MultiviewSlot>(1);
    readonly canOpenMultiview = input(false);
    readonly multiviewAddRequested = output<void>();
    readonly multiviewLayoutRequested = output<MultiviewLayout>();
    readonly initialVolumeOverride = input<number | null>(null);
    readonly retryEnabled = input(true);
    readonly revealSourceList = input<() => void>();
    readonly liveSubtitlesOff = model(false);
    readonly showCaptions = input(true);
    readonly recordingFolder = input('');
    readonly recordingMetadata = input<RecordingStartMetadata | null>(null);
    readonly seriesNavigation = input<SeriesPlaybackNavigation | null>(null);
    readonly mediaTitle = input<PlayerMediaTitle | null>(null);
    readonly upNext = input<PlayerUpNextItem | null>(null);
    /** Catch-up programmes drawn as track segments; they outrank chapters. */
    readonly timelineSegments = input<readonly PlayerTimelineSegment[] | null>(
        null
    );
    /** See `PlayerControlsComponent.fullscreenTarget`; null keeps the root. */
    readonly fullscreenTarget = input<HTMLElement | null>(null);

    readonly timeUpdate = output<PlayerTimeUpdate>();
    readonly playbackEnded = output<void>();
    readonly previousEpisodeRequested = output<void>();
    readonly nextEpisodeRequested = output<void>();
    /** Clean recording stop — the host answers with EPG stop enrichment. */
    readonly recordingStopped = output<RecordingStoppedEvent>();

    private readonly overlayVisibility = inject(
        EmbeddedMpvOverlayVisibilityService
    );
    private readonly translate = inject(TranslateService);
    /**
     * Ticks when the active language or a loaded translation file changes.
     * translate.instant() is invisible to the signal graph, so every
     * computed()/template helper that calls it must read this signal first —
     * otherwise labels keep the previous language (or the raw key when the
     * component mounts before the translation file finishes loading).
     */
    private readonly translationsTick = injectTranslationTick();
    readonly controller = inject(EmbeddedMpvSessionController);
    private readonly videoFitSessionId = computed(() =>
        this.controller.sessionId()
    );
    private readonly videoFitAvailable = computed(
        () => this.capabilities().videoFit === true
    );
    readonly videoFitCommand = computed(() => {
        if (
            !this.videoFitSessionId() ||
            !this.videoFitAvailable() ||
            !this.videoFitReady()
        )
            return null;
        return (mode: 'original' | 'crop' | 'stretch'): void => {
            void this.controller.setVideoFit(mode);
        };
    });
    private readonly fitStore = inject(PlayerVideoFitStore);
    // Companion slots share the fullscreen stage but own their fit until teardown.
    private readonly companionFit = signal<VideoFitMode>('original');
    readonly videoFitMode = computed(() =>
        this.multiviewSlot() === 1 ? this.fitStore.mode() : this.companionFit()
    );
    // Linux replaces its MPV process on load; wait until polling confirms IPC readiness.
    readonly videoFitReady = computed(
        () =>
            this.support()?.platform !== 'linux' ||
            this.session()?.status === 'playing' ||
            this.session()?.status === 'paused'
    );
    readonly sharedControls = inject(EmbeddedMpvControlsAdapter);
    private readonly shortcuts = new EmbeddedMpvShortcuts();
    readonly menus = new EmbeddedMpvMenuState();
    readonly feedback = new EmbeddedMpvFeedback();
    readonly dockPanels: EmbeddedMpvDockPanelState;

    readonly viewport = viewChild<ElementRef<HTMLDivElement>>('viewport');
    readonly playerRoot = viewChild<ElementRef<HTMLDivElement>>('playerRoot');
    readonly playerSurface = computed(
        () => this.playerRoot()?.nativeElement ?? null
    );
    readonly dockLayout = new EmbeddedMpvDockLayout(
        () => ({
            live: this.isLivePlayback(),
            fixedTransportButtons:
                1 +
                (this.sharedControls.capabilities().liveEdge ? 1 : 0) +
                (this.showSeriesNavigation() ? 2 : 0),
            actions: this.dockActions(),
        }),
        this.playerSurface,
        this.menus
    );
    /** Element that owns DOM fullscreen: the host's target, else the root. */
    readonly fullscreenSurface = computed(
        () => this.fullscreenTarget() ?? this.playerSurface()
    );
    readonly sharedShortcutsEnabled = computed(
        () => !this.overlayVisibility.overlayActive()
    );

    readonly support = this.controller.support;
    readonly session = this.controller.session;
    /** Catch-up programmes first, else the file's chapters; see the helper. */
    readonly controlsTimelineSegments = computed(
        () =>
            embeddedMpvTimelineSegments(
                this.timelineSegments(),
                this.session()
            ),
        { equal: sameTimelineSegments }
    );
    /** Intro / recap chapters of the file, for the "Skip intro" button. */
    readonly skipSegments = injectEmbeddedMpvSkipSegments(this.session);
    readonly stalled = this.controller.stalled;

    readonly volume = signal(readStoredVolume());
    readonly isFullscreen = signal(false);
    readonly controlsVisible = signal(true);

    readonly speedPresets = SPEED_PRESETS;
    readonly aspectPresets = ASPECT_PRESETS;

    readonly isSupported = computed(() => this.support()?.supported ?? false);
    readonly isFrameCopyEngine = computed(
        () => this.support()?.engine === 'frame-copy'
    );
    readonly capabilities = computed(
        () =>
            this.support()?.capabilities ?? {
                subtitles: false,
                playbackSpeed: false,
                aspectOverride: false,
                screenshot: false,
                recording: false,
            }
    );
    readonly isLoading = computed(
        () =>
            !this.support() ||
            this.session()?.status === 'loading' ||
            (!this.session() && this.isSupported())
    );
    readonly isPaused = computed(
        () =>
            this.session()?.status === 'paused' ||
            this.session()?.status === 'idle' ||
            this.session()?.status === 'ended'
    );
    readonly isPlaying = computed(() => this.session()?.status === 'playing');
    readonly isErrored = computed(() => this.session()?.status === 'error');
    readonly httpError = computed(
        () =>
            this.isErrored() &&
            !this.isReconnecting() &&
            embeddedMpvHttpStatus(this.session()?.error)
    );
    /**
     * The main process is waiting to reload a dropped stream or has the
     * reload in flight (see embedded-mpv-reconnect.ts); shown like an error
     * with a countdown-free "attempt N of M" line, Retry still available.
     */
    readonly reconnectInfo = computed(() => this.session()?.reconnect ?? null);
    readonly isReconnecting = computed(() => this.reconnectInfo() !== null);
    readonly isLivePlayback = computed(() => {
        const playback = this.playback();
        if (typeof playback.isLive === 'boolean') {
            return playback.isLive;
        }

        return !playback.contentInfo;
    });
    private readonly initialSubtitlesOff = computed(
        () =>
            this.capabilities().subtitles &&
            (!this.showCaptions() ||
                (this.isLivePlayback() && this.liveSubtitlesOff()))
    );
    /**
     * A live stream that ended and is not being reconnected: a broadcast
     * never ends on its own, so this is a loss the viewer must be able to
     * act on — the `ended` state otherwise looks like a paused player.
     */
    readonly isLiveEnded = computed(
        () => this.isLivePlayback() && this.session()?.status === 'ended'
    );
    readonly sourceSearch = connectEmbeddedMpvSourceSearch(this);
    readonly showRecovery = computed(
        () => this.isErrored() || this.isReconnecting() || this.isLiveEnded()
    );
    private readonly hideNativeView = computed(
        () =>
            !this.isFrameCopyEngine() &&
            (this.overlayVisibility.overlayActive() || this.showRecovery())
    );
    readonly canSeek = computed(
        () =>
            !this.isLivePlayback() && (this.session()?.durationSeconds ?? 0) > 0
    );
    readonly canFullscreen = computed(
        () =>
            typeof document !== 'undefined' &&
            Boolean(this.fullscreenSurface()?.requestFullscreen) &&
            Boolean(document.exitFullscreen)
    );
    readonly statusLabel = computed(() => {
        this.translationsTick();
        const session = this.session();
        if (session?.reconnect) {
            return this.translate.instant('EMBEDDED_MPV.PLAYER.RECONNECTING', {
                attempt: session.reconnect.attempt,
                maxAttempts: session.reconnect.maxAttempts,
            });
        }
        if (session?.status === 'error') {
            return embeddedMpvErrorLabel(session.error, this.translate);
        }
        if (session?.status === 'ended' && this.isLivePlayback()) {
            return this.translate.instant('EMBEDDED_MPV.PLAYER.STREAM_ENDED');
        }
        if (!this.support()) {
            return this.translate.instant(
                'EMBEDDED_MPV.PLAYER.CHECKING_SUPPORT'
            );
        }
        if (!this.isSupported()) {
            return (
                this.support()?.reason ||
                this.translate.instant('EMBEDDED_MPV.PLAYER.NOT_AVAILABLE')
            );
        }
        if (!session || session.status === 'loading') {
            return this.translate.instant('EMBEDDED_MPV.PLAYER.LOADING_STREAM');
        }
        return '';
    });
    readonly fullscreenLabel = computed(() => {
        this.translationsTick();
        return this.translate.instant(
            this.isFullscreen()
                ? 'EMBEDDED_MPV.PLAYER.EXIT_FULLSCREEN'
                : 'EMBEDDED_MPV.PLAYER.ENTER_FULLSCREEN'
        );
    });
    readonly audioTracks = computed(() => this.session()?.audioTracks ?? []);
    readonly hasAudioTracks = computed(() => this.audioTracks().length > 1);
    readonly subtitleTracks = computed(
        () => this.session()?.subtitleTracks ?? []
    );
    /** A track to pick, or an engine that can load a subtitle file. */
    readonly canChooseSubtitles = computed(
        () =>
            this.capabilities().subtitles &&
            (this.subtitleTracks().length > 0 ||
                this.capabilities().externalSubtitles === true)
    );
    readonly selectedSubtitleTrackId = computed(
        () => this.session()?.selectedSubtitleTrackId ?? null
    );
    readonly playbackSpeed = computed(() => this.session()?.playbackSpeed ?? 1);
    readonly aspectOverride = computed(
        () => this.session()?.aspectOverride ?? 'no'
    );
    readonly volumeIcon = computed(() => volumeIcon(this.volume()));
    readonly volumeLabel = computed(() => {
        this.translationsTick();
        return this.translate.instant('EMBEDDED_MPV.PLAYER.VOLUME_LABEL', {
            percent: Math.round(this.volume() * 100),
        });
    });
    readonly volumePercent = computed(
        () => `${Math.round(this.volume() * 100)}%`
    );
    readonly dockPanelBackLabel = computed(() => {
        this.translationsTick();
        return this.translate.instant('EMBEDDED_MPV.PLAYER.BACK');
    });
    /**
     * Non-null while the user drags the timeline: the slider and time label
     * preview this value locally and the single seek IPC call is deferred to
     * the release (`change`) event instead of firing per drag pixel.
     */
    readonly scrubPosition = signal<number | null>(null);
    readonly timelineValue = computed(
        () =>
            this.scrubPosition() ??
            Math.max(0, this.session()?.positionSeconds ?? 0)
    );
    readonly controlsAreVisible = computed(
        () =>
            this.showControls() &&
            this.isSupported() &&
            (this.controlsVisible() ||
                this.isLoading() ||
                this.isPaused() ||
                this.menus.anyOpen() ||
                Boolean(this.statusLabel()))
    );
    /** The video fills the player; controls cover it only while shown. */
    readonly controlsOverlay = computed(
        () => !this.isFrameCopyEngine() && !!this.capabilities().controlsOverlay
    );
    readonly hideCursor = computed(
        () =>
            this.isFullscreen() &&
            this.isPlaying() &&
            !this.controlsAreVisible()
    );
    readonly canRecord = computed(
        () =>
            this.capabilities().recording &&
            this.isLivePlayback() &&
            this.isSupported() &&
            !this.isErrored()
    );
    /** Dock actions on offer, before the width decides inline or More. */
    private readonly dockActions = computed(() => {
        const caps = this.capabilities();
        const available: EmbeddedMpvOverflowAction[] = [];
        if (this.hasAudioTracks()) available.push('audio');
        if (this.canChooseSubtitles()) available.push('subtitle');
        if (caps.playbackSpeed) available.push('speed');
        if (this.videoFitCommand()) available.push('fit');
        if (caps.pictureAdjust) available.push('picture');
        if (caps.aspectOverride) available.push('aspect');
        if (this.canRecord()) available.push('record');
        return available;
    });
    readonly isRecording = computed(
        () => this.session()?.recording?.active === true
    );
    readonly showSeriesNavigation = computed(
        () => !this.isLivePlayback() && this.seriesNavigation() !== null
    );
    readonly canPreviousEpisode = computed(
        () =>
            this.showSeriesNavigation() &&
            this.seriesNavigation()?.canPrevious === true
    );
    readonly canNextEpisode = computed(
        () =>
            this.showSeriesNavigation() &&
            this.seriesNavigation()?.canNext === true
    );
    readonly recordingElapsed = computed(() => {
        const startedAt = this.session()?.recording?.startedAt;
        this.recordingTick();
        if (!startedAt) {
            return 0;
        }
        const startedAtMs = Date.parse(startedAt);
        if (!Number.isFinite(startedAtMs)) {
            return 0;
        }
        return Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000));
    });
    readonly recordingStatusText = computed(() => {
        if (this.isRecording()) {
            return `REC ${formatTime(this.recordingElapsed())}`;
        }
        return this.recordingMessage();
    });

    private mutedVolume = 0;
    private recordingMessageTimer: number | null = null;
    private lastEndedSessionId: string | null = null;
    private readonly recordingTick = signal(Date.now());
    private readonly recordingMessage = signal<string | null>(null);
    private readonly legacyInteractions: EmbeddedMpvLegacyInteractions;

    private readonly onFullscreenChange = () => {
        this.syncFullscreenState();
        this.legacyInteractions.revealControls();
        this.controller.triggerBoundsSync();
    };

    private syncFullscreenState(): void {
        const surface = this.fullscreenSurface();
        this.isFullscreen.set(
            Boolean(
                surface &&
                typeof document !== 'undefined' &&
                document.fullscreenElement === surface
            )
        );
    }

    constructor() {
        this.legacyInteractions = new EmbeddedMpvLegacyInteractions({
            isAvailable: () => !this.isFrameCopyEngine(),
            playerRoot: () => this.playerRoot()?.nativeElement ?? null,
            menus: this.menus,
            controlsVisible: this.controlsVisible,
            isLoading: this.isLoading,
            isErrored: this.isErrored,
            isStalled: this.stalled,
            isPlaying: this.isPlaying,
            statusLabel: this.statusLabel,
            togglePaused: () => this.togglePaused(),
            toggleFullscreen: () => this.toggleFullscreen(),
        });
        this.legacyInteractions.attach();

        this.dockPanels = this.createDockPanels();

        this.sharedControls.configure({
            videoFit: {
                mode: this.videoFitMode,
                available: computed(() => this.videoFitCommand() !== null),
                select: (mode) => this.selectVideoFit(mode),
            },
            playback: this.playback,
            volumeController: () =>
                this.sharedVolumeController() ?? this.controller,
            volumeCommandsEnabled: this.showControls,
            selectSubtitleTrack: this.applySubtitleTrack,
            seriesNavigation: this.seriesNavigation,
            recordingFolder: this.recordingFolder,
            recordingMetadata: this.recordingMetadata,
        });

        // Single owner of the "a recording just stopped" edge, for every
        // engine and every trigger — the controls button, the download
        // manager's Stop (which talks to the main process directly and never
        // reaches this component's own toggle), or mpv stopping on its own.
        // The host answers with EPG stop enrichment.
        let previousRecording: {
            targetPath: string;
            startedAt: string | null;
            epgChannelId: string | null;
            sourceItemKey: string | null;
        } | null = null;
        effect(() => {
            const recording = this.controller.session()?.recording;
            untracked(() => {
                if (recording?.active && recording.targetPath) {
                    previousRecording = {
                        targetPath: recording.targetPath,
                        startedAt: recording.startedAt ?? null,
                        // Captured while it is still the recorded channel: a
                        // channel switch auto-stops the recording and moves
                        // the host's state on before the stop is handled.
                        epgChannelId:
                            previousRecording?.epgChannelId ??
                            this.recordingMetadata()?.epgChannelId ??
                            null,
                        sourceItemKey:
                            previousRecording?.sourceItemKey ??
                            this.recordingMetadata()?.sourceItemKey ??
                            null,
                    };
                    return;
                }
                if (!previousRecording) {
                    return;
                }
                const stopped = previousRecording;
                previousRecording = null;
                this.recordingStopped.emit({
                    targetPath: stopped.targetPath,
                    startedAt: stopped.startedAt,
                    endedAt: new Date().toISOString(),
                    epgChannelId: stopped.epgChannelId,
                    sourceItemKey: stopped.sourceItemKey,
                });
            });
        });

        if (typeof document !== 'undefined') {
            document.addEventListener(
                'fullscreenchange',
                this.onFullscreenChange
            );
        }
        // A player remounted for the next episode can start inside the
        // host-owned fullscreen; no `fullscreenchange` fires for it, so the
        // state is read once the fullscreen surface resolves.
        effect(() => {
            void this.fullscreenSurface();
            untracked(() => this.syncFullscreenState());
        });

        this.controller.setBoundsProvider((host) => this.measureViewport(host));

        this.shortcuts.attach({
            isAvailable: () =>
                this.legacyInteractions.isAvailable() &&
                !this.overlayVisibility.overlayActive(),
            hostElement: () => this.playerRoot()?.nativeElement ?? null,
            arrowKeysBlocked: () => this.menus.dockPanelOpen(),
            onEscape: () => this.legacyInteractions.closePopovers(),
            togglePaused: () => void this.togglePaused(),
            toggleFullscreen: () => void this.toggleFullscreen(),
            seekBy: (delta) => void this.seekBy(delta),
            adjustVolume: (delta) => this.adjustVolume(delta),
            toggleMute: () => this.toggleMute(),
        });

        effect((onCleanup) => {
            const viewport = this.viewport();
            const playback = this.playback();
            const supported = this.isSupported();
            this.controller.retryToken();

            if (
                !viewport ||
                !playback.streamUrl ||
                !supported ||
                !window.electron
            ) {
                return;
            }

            // volume is read untracked so adjusting it during playback does
            // not re-trigger this effect (which would tear down and recreate
            // the session, restarting the stream from the beginning).
            // Subsequent volume changes flow through controller.applyVolume.
            this.setRecordingMessage(null);
            const teardown = this.controller.startSession(
                viewport.nativeElement,
                this.withStartOver(playback),
                untracked(() => this.initialVolumeOverride() ?? this.volume()),
                untracked(this.initialSubtitlesOff)
            );
            onCleanup(teardown);
        });

        effect(() => {
            this.hideNativeView();
            if (this.controlsOverlay()) this.controlsAreVisible();
            this.controller.triggerBoundsSync();
        });

        let overriddenSession: string | null = null;
        effect(() => {
            const command = this.videoFitCommand();
            const mode = this.videoFitMode();
            const id = this.videoFitSessionId();
            if (!command || !id) return;
            // Fit restores the native baseline only in an overridden session.
            if (mode === 'original' && overriddenSession !== id) return;
            untracked(() => command(mode));
            overriddenSession = mode === 'original' ? null : id;
        });

        effect(() => {
            const panelOpen = this.menus.dockPanelOpen();
            untracked(() => this.dockPanels.handlePanelOpenChange(panelOpen));
        });

        effect(() => {
            const session = this.session();
            if (!session) {
                this.lastEndedSessionId = null;
                return;
            }
            // Side effects must not pull in transitive signal deps via
            // scheduleControlsHide — otherwise opening a popover, pausing, or
            // hovering would re-run this body and re-emit timeUpdate (which
            // could feed back into playback inputs and restart the stream).
            untracked(() => {
                this.volume.set(session.volume);
                this.timeUpdate.emit(embeddedMpvTimeUpdate(session));
                this.legacyInteractions.scheduleControlsHide();
            });
        });

        effect(() => {
            const session = this.session();
            // An `ended` the main process is reloading is a dropped
            // connection, not the end: autoplay would skip the rest of the
            // episode (#1902).
            if (!session || session.status !== 'ended' || session.reconnect) {
                return;
            }
            if (this.lastEndedSessionId === session.id) {
                return;
            }

            this.lastEndedSessionId = session.id;
            this.playbackEnded.emit();
        });

        effect((onCleanup) => {
            if (this.isFrameCopyEngine() || !this.isRecording()) {
                return;
            }
            this.recordingTick.set(Date.now());
            const intervalId = window.setInterval(
                () => this.recordingTick.set(Date.now()),
                1000
            );
            onCleanup(() => window.clearInterval(intervalId));
        });

        effect(() => {
            const isFrameCopyEngine = this.isFrameCopyEngine();
            untracked(() => {
                this.feedback.clear();
                this.setRecordingMessage(null);
                this.legacyInteractions.handleEngineTransition(
                    isFrameCopyEngine
                );
            });
        });
    }

    private createDockPanels(): EmbeddedMpvDockPanelState {
        const translateLabel = (key: string): string => {
            this.translationsTick();
            return this.translate.instant(key);
        };
        return new EmbeddedMpvDockPanelState({
            menus: this.menus,
            audioTracks: this.audioTracks,
            subtitleTracks: this.subtitleTracks,
            selectedSubtitleTrackId: this.selectedSubtitleTrackId,
            subtitleActions: new EmbeddedMpvDockSubtitleActions({
                controls: this.sharedControls,
                translateLabel,
            }),
            playbackSpeed: this.playbackSpeed,
            aspectOverride: this.aspectOverride,
            translateLabel,
            audioTrackLabel: (track, index) => this.trackLabel(track, index),
            subtitleTrackLabel: (track, index) =>
                this.subtitleLabel(track, index),
            aspectLabel: (aspect) => this.aspectLabel(aspect),
            selectAudioTrack: (trackId) => void this.selectAudioTrack(trackId),
            selectSubtitleTrack: (trackId) =>
                void this.selectSubtitleTrack(trackId),
            selectSpeed: (speed) => void this.selectSpeed(speed),
            selectAspect: (aspect) => void this.selectAspect(aspect),
            videoFitMode: this.videoFitMode,
            selectVideoFit: (mode) => this.selectVideoFit(mode),
            overflowActions: () => this.dockLayout.plan().folded,
            isRecording: this.isRecording,
            toggleRecording: () => void this.toggleRecording(),
            closePanels: () => this.legacyInteractions.closePopovers(),
            playerRoot: () => this.playerRoot()?.nativeElement ?? null,
            revealControls: () => this.legacyInteractions.revealControls(),
        });
    }

    private measureViewport(host: HTMLElement) {
        // The frame-copy engine paints into an ordinary DOM canvas: dialogs
        // and overlays stack above it natively, so the hide-offscreen
        // compositor workaround must not shrink its render size.
        if (this.isFrameCopyEngine()) {
            return measureBounds(host);
        }
        // A native child obscures the DOM error message and Retry button.
        if (this.hideNativeView()) {
            return HIDDEN_BOUNDS;
        }
        // Control menus render as horizontal panels inside the fixed-height
        // dock strip, so open menus never require shrinking the native view.
        return this.controlsOverlay()
            ? measureOverlaidBounds(host, this.controlsAreVisible())
            : measureBounds(host);
    }

    ngOnDestroy(): void {
        this.shortcuts.detach();
        this.feedback.dispose();
        if (typeof document !== 'undefined') {
            document.removeEventListener(
                'fullscreenchange',
                this.onFullscreenChange
            );
        }
        this.legacyInteractions.dispose();
        this.clearRecordingMessageTimer();
    }

    onPlayerInteraction(): void {
        this.legacyInteractions.onPlayerInteraction();
    }

    onViewportClick(event: MouseEvent): void {
        if (!this.showControls() && event.target instanceof HTMLCanvasElement)
            this.inactiveSurfaceClicked.emit();
        this.legacyInteractions.onViewportClick(event);
    }

    onPlayerDblClick(event: MouseEvent): void {
        this.legacyInteractions.onPlayerDblClick(event);
    }

    async togglePaused(): Promise<void> {
        this.legacyInteractions.revealControls();
        await this.controller.togglePaused();
    }

    async toggleFullscreen(): Promise<void> {
        this.legacyInteractions.revealControls();
        const surface = this.fullscreenSurface();
        if (!surface || !this.canFullscreen()) {
            return;
        }
        try {
            if (document.fullscreenElement === surface) {
                await document.exitFullscreen();
            } else {
                await surface.requestFullscreen();
            }
        } catch {
            return;
        } finally {
            this.controller.triggerBoundsSync();
        }
    }

    async seekBy(deltaSeconds: number): Promise<void> {
        this.legacyInteractions.revealControls();
        const ok = await this.controller.seekBy(deltaSeconds);
        if (ok) {
            this.feedback.flash(
                deltaSeconds >= 0 ? 'forward_10' : 'replay_10',
                `${deltaSeconds >= 0 ? '+' : ''}${Math.round(deltaSeconds)}s`
            );
        }
    }

    /** Restarted from zero by the viewer; later retries keep that start. */
    private startOverPlayback: ResolvedPortalPlayback | null = null;

    startOver(): void {
        this.legacyInteractions.revealControls();
        if (this.isPlaying() || this.session()?.status === 'paused') {
            void this.controller.seekTo(0);
        } else if (this.retryEnabled()) {
            // A failed session cannot seek: reload the file from zero.
            this.startOverPlayback = this.playback();
            this.controller.retry();
        }
    }

    private withStartOver(
        playback: ResolvedPortalPlayback
    ): ResolvedPortalPlayback {
        return this.startOverPlayback === playback
            ? { ...playback, startTime: 0 }
            : playback;
    }

    /** Legacy dock only; the shared controls call the adapter themselves. */
    jumpToLiveEdge(): void {
        this.legacyInteractions.revealControls();
        this.sharedControls.jumpToLiveEdge();
    }

    requestPreviousEpisode(): void {
        this.legacyInteractions.revealControls();
        if (!this.canPreviousEpisode()) {
            return;
        }
        this.previousEpisodeRequested.emit();
    }

    requestNextEpisode(): void {
        this.legacyInteractions.revealControls();
        if (!this.canNextEpisode()) {
            return;
        }
        this.nextEpisodeRequested.emit();
    }

    onTimelineInput(event: Event): void {
        this.legacyInteractions.revealControls();
        this.scrubPosition.set(
            Number((event.target as HTMLInputElement).value)
        );
    }

    async onTimelineCommit(event: Event): Promise<void> {
        const target = Number((event.target as HTMLInputElement).value);
        this.scrubPosition.set(null);
        await this.controller.seekTo(target);
    }

    onVolumeInput(event: Event): void {
        const next = Number((event.target as HTMLInputElement).value);
        this.applyVolume(next);
        this.legacyInteractions.revealControls(false);
    }

    onVolumeWheel(event: WheelEvent): void {
        event.preventDefault();
        this.adjustVolume(event.deltaY > 0 ? -0.05 : 0.05);
    }

    onVolumeHoverEnter(): void {
        this.legacyInteractions.onVolumeHoverEnter();
    }

    onVolumeHoverLeave(): void {
        this.legacyInteractions.onVolumeHoverLeave();
    }

    toggleMute(): void {
        const current = this.volume();
        if (current > 0) {
            this.mutedVolume = current;
            this.applyVolume(0);
            this.feedback.flash(
                'volume_off',
                this.translate.instant('EMBEDDED_MPV.PLAYER.MUTED')
            );
        } else {
            const restored = this.mutedVolume || 0.5;
            this.applyVolume(restored);
            this.feedback.flash(
                volumeIcon(restored),
                `${Math.round(restored * 100)}%`
            );
        }
        this.legacyInteractions.revealControls();
    }

    toggleMoreMenu(): void {
        this.dockPanels.toggle('more');
    }
    toggleAudioMenu(): void {
        this.dockPanels.toggle('audio');
    }
    toggleSubtitleMenu(): void {
        this.dockPanels.toggle('subtitle');
    }
    toggleSpeedMenu(): void {
        this.dockPanels.toggle('speed');
    }
    toggleAspectMenu(): void {
        this.dockPanels.toggle('aspect');
    }
    toggleFitMenu(): void {
        this.dockPanels.toggle('fit');
    }
    togglePictureMenu(): void {
        this.dockPanels.toggle('picture');
    }
    /** Native-view picture strip: same store and commands as the panel. */
    changePicture(change: PictureAdjustmentChange): void {
        this.legacyInteractions.revealControls(false);
        this.sharedControls.commands.setPictureAdjustments(
            change.values,
            change.commit
        );
    }

    /** Native-view fit picker lives in the dock: a CDK menu would hide MPV. */
    selectVideoFit(mode: VideoFitMode): void {
        if (this.multiviewSlot() === 1) this.fitStore.select(mode);
        else this.companionFit.set(mode);
        this.menus.close('fit');
        this.legacyInteractions.scheduleControlsHide();
    }

    async selectAudioTrack(trackId: number): Promise<void> {
        this.legacyInteractions.revealControls(false);
        await this.controller.setAudioTrack(trackId);
        this.menus.close('audio');
        this.legacyInteractions.scheduleControlsHide();
    }

    private readonly applySubtitleTrack = (trackId: number): Promise<void> => {
        if (this.isLivePlayback()) {
            this.liveSubtitlesOff.set(trackId === -1);
        }
        return this.controller.setSubtitleTrack(trackId);
    };

    async selectSubtitleTrack(trackId: number): Promise<void> {
        this.legacyInteractions.revealControls(false);
        await this.applySubtitleTrack(trackId);
        this.menus.close('subtitle');
        this.legacyInteractions.scheduleControlsHide();
    }

    async selectSpeed(speed: number): Promise<void> {
        this.legacyInteractions.revealControls(false);
        await this.controller.setSpeed(speed);
        this.menus.close('speed');
        this.legacyInteractions.scheduleControlsHide();
    }

    async selectAspect(aspect: string): Promise<void> {
        this.legacyInteractions.revealControls(false);
        await this.controller.setAspect(aspect);
        this.menus.close('aspect');
        this.legacyInteractions.scheduleControlsHide();
    }

    async toggleRecording(): Promise<void> {
        if (!this.canRecord()) {
            return;
        }

        this.legacyInteractions.revealControls(false);
        if (this.isRecording()) {
            const recording = await this.controller.stopRecording();
            if (recording?.targetPath) {
                // recordingStopped is emitted by the session watcher in the
                // constructor, which also covers stops triggered elsewhere.
                this.setRecordingMessage(
                    this.translate.instant('EMBEDDED_MPV.PLAYER.SAVED_TO', {
                        path: recording.targetPath,
                    }),
                    {
                        autoDismiss: true,
                    }
                );
                this.feedback.flash(
                    'check_circle',
                    this.translate.instant(
                        'EMBEDDED_MPV.PLAYER.RECORDING_SAVED'
                    ),
                    1200
                );
            } else if (recording?.error) {
                this.setRecordingMessage(recording.error);
                this.flashRecordingFailed();
            } else {
                this.setRecordingMessage(
                    this.translate.instant(
                        'EMBEDDED_MPV.PLAYER.RECORDING_FAILED_TO_STOP'
                    )
                );
                this.flashRecordingFailed();
            }
            this.legacyInteractions.scheduleControlsHide();
            return;
        }

        this.setRecordingMessage(null);
        const recording = await this.controller.startRecording(
            this.recordingFolder(),
            this.playback().title,
            this.recordingMetadata() ?? undefined
        );
        if (recording?.active) {
            this.feedback.flash(
                'fiber_manual_record',
                this.translate.instant('EMBEDDED_MPV.PLAYER.RECORDING'),
                900
            );
        } else if (recording?.error) {
            this.setRecordingMessage(recording.error);
            this.flashRecordingFailed();
        } else {
            this.setRecordingMessage(
                this.translate.instant(
                    'EMBEDDED_MPV.PLAYER.RECORDING_FAILED_TO_START'
                )
            );
            this.flashRecordingFailed();
        }
    }

    private flashRecordingFailed(): void {
        this.feedback.flash(
            'error_outline',
            this.translate.instant('EMBEDDED_MPV.PLAYER.RECORDING_FAILED'),
            1200
        );
    }

    retry(): void {
        if (!this.retryEnabled()) return;
        this.controller.retry();
    }

    async tryAnotherSource(): Promise<void> {
        if (this.isFullscreen()) {
            await this.toggleFullscreen();
            if (document.fullscreenElement) return;
        }
        this.revealSourceList()?.();
    }

    // These helpers run inside the template's reactive context, so the
    // translationsTick() read makes them re-evaluate on language changes.
    formatTime = formatTime;
    trackLabel = (track: EmbeddedMpvAudioTrack, index: number) => {
        this.translationsTick();
        return audioTrackLabel(track, index, {
            fallback: this.translate.instant(
                'EMBEDDED_MPV.PLAYER.AUDIO_TRACK_FALLBACK',
                { index: index + 1 }
            ),
            defaultLabel: this.translate.instant(
                'EMBEDDED_MPV.PLAYER.TRACK_DEFAULT'
            ),
        });
    };
    subtitleLabel = (track: EmbeddedMpvAudioTrack, index: number) => {
        this.translationsTick();
        return subtitleTrackLabel(track, index, {
            fallback: this.translate.instant(
                'EMBEDDED_MPV.PLAYER.SUBTITLE_TRACK_FALLBACK',
                { index: index + 1 }
            ),
            defaultLabel: this.translate.instant(
                'EMBEDDED_MPV.PLAYER.TRACK_DEFAULT'
            ),
        });
    };
    speedLabel = speedLabel;
    aspectLabel = (aspect: string) => {
        this.translationsTick();
        return aspect === 'no'
            ? this.translate.instant('EMBEDDED_MPV.PLAYER.ASPECT_DEFAULT')
            : aspectLabel(aspect);
    };

    private setRecordingMessage(
        message: string | null,
        options: { autoDismiss?: boolean } = {}
    ): void {
        this.clearRecordingMessageTimer();
        this.recordingMessage.set(message);

        if (!message || !options.autoDismiss) {
            return;
        }

        this.recordingMessageTimer = window.setTimeout(() => {
            if (this.recordingMessage() === message) {
                this.recordingMessage.set(null);
            }
            this.recordingMessageTimer = null;
        }, RECORDING_MESSAGE_DISMISS_DELAY_MS);
    }

    private clearRecordingMessageTimer(): void {
        if (this.recordingMessageTimer === null) {
            return;
        }
        window.clearTimeout(this.recordingMessageTimer);
        this.recordingMessageTimer = null;
    }

    private adjustVolume(delta: number): void {
        const next = Math.max(0, Math.min(1, this.volume() + delta));
        this.applyVolume(next);
        this.legacyInteractions.revealControls();
        this.feedback.flash(volumeIcon(next), `${Math.round(next * 100)}%`);
    }

    private applyVolume(value: number): void {
        this.volume.set(value);
        persistVolume(value);
        void this.controller.applyVolume(value);
    }
}
