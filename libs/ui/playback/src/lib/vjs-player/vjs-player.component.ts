import { PlayerVideoFitComponent } from '../player-controls/player-video-fit.component';
import {
    Component,
    ElementRef,
    OnChanges,
    OnDestroy,
    OnInit,
    SimpleChanges,
    ViewEncapsulation,
    inject,
    input,
    output,
    signal,
    viewChild,
    ChangeDetectionStrategy,
} from '@angular/core';
import { createDevLogger } from '@iptvnator/shared/interfaces';
import { injectStyledVideoJs } from './vjs-player-styles';
import 'videojs-contrib-quality-levels';
import 'videojs-quality-selector-hls';
import { type PlaybackDiagnostic } from '@iptvnator/playback/util';
import { createVideoJsPlaybackDiagnostic } from './vjs-playback-diagnostics';
import {
    injectWebVideoControls,
    type LegacyPlayerShortcuts,
    PlayerControlsComponent,
    type PlayerMediaTitle,
    PlayerUpNextItem,
    type PlayerTimelineSegment,
    WEB_PLAYER_SHARED_CONTROLS,
    WebVideoControlsAdapter,
} from '../player-controls';
import { SeriesPlaybackNavigationControlsComponent } from '../portal-inline-player/series-playback-navigation-controls.component';
import type { SeriesPlaybackNavigation } from '../portal-inline-player/series-playback-navigation';
import { logVjsAudioTracks, setupVjsAudioTrackMenu } from './vjs-audio-tracks';
import { VjsLegacyTracks } from './vjs-legacy-tracks';
import { VjsMpegTsSession } from './vjs-mpegts-session';
import { attachVjsLegacyShortcuts } from './vjs-legacy-shortcuts';
import { attachVjsPointerFocusRelease } from './vjs-pointer-focus-release';
import { VjsPlayerControlsBridge } from './vjs-player-controls.bridge';
import {
    createVjsPlayerOptions,
    exitOwnedVjsFullscreen,
    initializeVjsQualitySelector,
    queueVjsTask,
    bindVjsPlayerEvents,
    shouldChangeVjsSource,
} from './vjs-player-setup';
import { VjsPlayerResetCoordinator } from './vjs-player-reset-coordinator';
import {
    type VideoJsPlayer,
    type VideoPlayerOptions,
    type VideoPlayerSource,
    getVideoJsTechVideo,
} from './vjs-player.types';
import { VjsVideoElementSession } from './vjs-video-element-session';
import { watchVjsHevcSegments } from './vjs-hevc-segment-watch';
import { VjsHlsWaitState } from './vjs-hls-wait-state';
import { TranslatePipe } from '@ngx-translate/core';
import { MatIcon } from '@angular/material/icon';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';

const debugVjsPlayer = createDevLogger('VjsPlayer');

@Component({
    selector: 'app-vjs-player',
    templateUrl: './vjs-player.component.html',
    styleUrls: ['./vjs-player.component.scss'],
    encapsulation: ViewEncapsulation.None,
    imports: [
        PlayerVideoFitComponent,
        PlayerControlsComponent,
        SeriesPlaybackNavigationControlsComponent,
        TranslatePipe,
        MatIcon,
    ],
    providers: [WebVideoControlsAdapter],
    changeDetection: ChangeDetectionStrategy.OnPush,
    standalone: true,
})
export class VjsPlayerComponent implements OnInit, OnChanges, OnDestroy {
    readonly target =
        viewChild.required<ElementRef<HTMLVideoElement>>('target');
    readonly playerRoot = viewChild<ElementRef<HTMLElement>>('playerRoot');
    readonly options = input.required<VideoPlayerOptions>();
    readonly volume = input(1);
    readonly startTime = input(0);
    readonly seriesNavigation = input<SeriesPlaybackNavigation | null>(null);
    readonly interactionEnabled = input(true);
    readonly showCaptions = input(false);
    readonly mediaTitle = input<PlayerMediaTitle | null>(null);
    readonly upNext = input<PlayerUpNextItem | null>(null);
    /** Catch-up programmes drawn as track segments; null draws one. */
    readonly timelineSegments = input<readonly PlayerTimelineSegment[] | null>(
        null
    );
    /** See `PlayerControlsComponent.fullscreenTarget`; null keeps the shell. */
    readonly fullscreenTarget = input<HTMLElement | null>(null);

    readonly timeUpdate = output<PlayerTimeUpdate>();
    readonly playbackIssue = output<PlaybackDiagnostic | null>();
    readonly playbackEnded = output<void>();
    readonly playbackStarted = output<void>();
    readonly retryRequested = output<void>();
    /** HLS video this engine would play as sound only; hls.js can show it. */
    readonly hevcSegmentsFound = output<void>();
    readonly hlsWait = new VjsHlsWaitState();
    readonly previousEpisodeRequested = output<void>();
    readonly nextEpisodeRequested = output<void>();

    readonly sharedControls = inject(WEB_PLAYER_SHARED_CONTROLS);
    readonly controlsAdapter = injectWebVideoControls();
    private readonly createVideoJsPlayer = injectStyledVideoJs();
    player!: VideoJsPlayer;

    private readonly seriesNavigationSignal =
        signal<SeriesPlaybackNavigation | null>(null);
    private readonly videoSession = new VjsVideoElementSession({
        releasePictureInPicture: !this.sharedControls,
        clearPlaybackIssue: () => this.playbackIssue.emit(null),
        emitPlaybackEnded: () => this.playbackEnded.emit(),
        emitPlaybackStarted: () => this.playbackStarted.emit(),
    });
    private readonly mpegTsSession = new VjsMpegTsSession({
        player: () => this.player,
        isLive: () => this.options().isLive !== false,
        emitPlaybackIssue: (issue) => this.playbackIssue.emit(issue),
        archiveSeek: () => this.options().archiveSeek,
    });
    private readonly resetCoordinator = new VjsPlayerResetCoordinator({
        player: () => this.player,
        fallbackVolume: () => this.volume(),
        queueTask: queueVjsTask,
        reportError: (error) =>
            debugVjsPlayer('Failed to reset Video.js player:', error),
    });
    private controlsBridge: VjsPlayerControlsBridge | null = null;
    /** Track ownership for the legacy chrome; null with shared controls. */
    private legacyTracks: VjsLegacyTracks | null = null;
    /** Keyboard shortcuts for the legacy chrome; null with shared controls. */
    private legacyShortcuts: LegacyPlayerShortcuts | null = null;
    /** Pointer focus release for the legacy chrome; null with shared controls. */
    private detachPointerFocusRelease: (() => void) | null = null;
    private desiredSource: VideoPlayerSource | null = null;
    private readyHandled = false;
    private destroyed = false;

    ngOnInit(): void {
        this.desiredSource = this.options().sources?.[0] ?? null;
        this.seriesNavigationSignal.set(this.seriesNavigation());
        if (this.sharedControls) {
            this.controlsAdapter.setContext({
                seriesNavigation: this.seriesNavigationSignal,
            });
        }

        const vjsOptions = createVjsPlayerOptions(
            this.options(),
            this.mpegTsSession.supports(this.desiredSource),
            this.sharedControls
        );
        const target = this.target().nativeElement;
        // Video.js reads the element before it loads the source.
        target.crossOrigin = this.options().crossOrigin ?? null;
        this.player = this.createVideoJsPlayer(
            target,
            vjsOptions,
            this.handlePlayerReady
        ) as unknown as VideoJsPlayer;
        bindVjsPlayerEvents(this.player, true, this.playerEvents);
        watchVjsHevcSegments(this.player, () => this.hevcSegmentsFound.emit());
        initializeVjsQualitySelector(this.player, this.sharedControls);
        if (!this.sharedControls) {
            this.legacyShortcuts = attachVjsLegacyShortcuts({
                player: () => this.player ?? null,
                hostElement: () => this.playerRoot()?.nativeElement ?? null,
                isAvailable: () => this.interactionEnabled(),
                isLive: () => this.options().isLive !== false,
            });
            const shell = this.playerRoot()?.nativeElement;
            if (shell) {
                this.detachPointerFocusRelease =
                    attachVjsPointerFocusRelease(shell);
            }
        }
    }

    ngOnChanges(changes: SimpleChanges): void {
        if (changes['seriesNavigation']) {
            this.seriesNavigationSignal.set(this.seriesNavigation());
        }
        if (changes['options']?.previousValue && this.player) {
            const { previousValue, currentValue } = changes['options'] as {
                previousValue: VideoPlayerOptions;
                currentValue: VideoPlayerOptions;
            };
            if (
                shouldChangeVjsSource(previousValue, currentValue, (source) =>
                    this.mpegTsSession.supports(source)
                )
            ) {
                this.changeSource(currentValue.sources?.[0] ?? null);
            } else {
                this.controlsBridge?.refreshInputs();
            }
        }
        if (changes['showCaptions']) {
            this.controlsBridge?.refreshInputs();
            this.legacyTracks?.refreshInputs();
        }
        if (changes['interactionEnabled']?.currentValue === false) {
            exitOwnedVjsFullscreen(
                this.sharedControls,
                this.fullscreenTarget() ?? this.playerRoot()?.nativeElement,
                (error) =>
                    debugVjsPlayer(
                        'Failed to exit Video.js player fullscreen:',
                        error
                    )
            );
        }
        if (changes['volume']?.currentValue !== undefined && this.player) {
            debugVjsPlayer(
                'Setting VideoJS player volume to:',
                changes['volume'].currentValue
            );
            this.player.volume(changes['volume'].currentValue);
        }
    }

    ngOnDestroy(): void {
        this.destroyed = true;
        this.hlsWait.clear();
        this.legacyShortcuts?.detach();
        this.legacyShortcuts = null;
        this.detachPointerFocusRelease?.();
        this.detachPointerFocusRelease = null;
        this.resetCoordinator.destroy();
        this.controlsBridge?.destroy();
        this.controlsBridge = null;
        this.legacyTracks?.destroy();
        this.legacyTracks = null;
        this.mpegTsSession.destroy();
        this.videoSession.destroy();
        if (this.player) {
            bindVjsPlayerEvents(this.player, false, this.playerEvents);
            this.player.dispose();
        }
    }

    private readonly handlePlayerReady = () => {
        if (this.destroyed || this.readyHandled) {
            return;
        }
        if (!this.player) {
            queueVjsTask(this.handlePlayerReady);
            return;
        }
        this.readyHandled = true;
        debugVjsPlayer(
            'Setting VideoJS player initial volume to:',
            this.volume()
        );
        this.player.volume(this.volume());
        this.initializeLegacyTracks();
        const video = this.bindCurrentTechVideo();
        if (video && this.resetCoordinator.canApplyReadySource()) {
            this.activateSource(this.desiredSource, video);
        }
    };

    private readonly handleLoadedMetadata = () => {
        this.bindCurrentTechVideo();
        this.mpegTsSession.resumeAt(this.startTime(), (seconds) =>
            this.player.currentTime(seconds)
        );
        this.playbackIssue.emit(null);
        this.legacyTracks?.bind();
        logVjsAudioTracks(this.player);
        setupVjsAudioTrackMenu(this.player);
        this.controlsBridge?.refreshInputs();
    };

    private readonly handleVideoJsError = () => {
        const source = this.desiredSource;
        const video =
            this.videoSession.video() ??
            getVideoJsTechVideo(this.player) ??
            this.target().nativeElement;
        this.mpegTsSession.syncDuration();
        // A failed seek never ticks; recovery resumes from its target.
        if (video.seeking) this.handleTimeUpdate();
        this.playbackIssue.emit(
            createVideoJsPlaybackDiagnostic(this.player, source, video)
        );
    };

    private readonly handleVolumeChange = () => {
        if (this.resetCoordinator.shouldSuppressVolumeChange()) return;
        const currentVolume = this.player.volume() ?? this.volume();
        localStorage.setItem('volume', currentVolume.toString());
    };

    private readonly handleTimeUpdate = () => {
        const archive = this.mpegTsSession.timeline();
        this.timeUpdate.emit({
            currentTime: archive?.position() ?? this.player.currentTime() ?? 0,
            duration: archive?.duration() ?? this.player.duration() ?? 0,
            playing: !this.player.paused() && !this.player.seeking(),
        });
    };

    private readonly handlePlayerReset = () => {
        this.player.volume(this.resetCoordinator.handlePlayerReset());
        this.controlsBridge?.clearSource();
        this.legacyTracks?.clear();
        this.mpegTsSession.destroy();
        this.restoreDesiredSourceAfterReset(true);
    };

    private readonly playerEvents = {
        loadedmetadata: this.handleLoadedMetadata,
        error: this.handleVideoJsError,
        volumechange: this.handleVolumeChange,
        timeupdate: this.handleTimeUpdate,
        pause: () => this.resetCoordinator.handlePause(),
        playerreset: this.handlePlayerReset,
    };

    private changeSource(source: VideoPlayerSource | null): void {
        this.hlsWait.clear();
        this.playbackIssue.emit(null);
        this.controlsBridge?.clearSource();
        this.legacyTracks?.clear();
        this.mpegTsSession.destroy();
        this.desiredSource = source;
        this.resetCoordinator.clearSourceApplied();

        if (!source || this.mpegTsSession.supports(source)) {
            this.resetCoordinator.requestReset();
            return;
        }

        if (this.resetCoordinator.cancelPendingReset()) return;
        this.player.src(source);
        const video = this.videoSession.video();
        if (video) this.hlsWait.bind(video, source);
        this.controlsBridge?.setSource();
        this.resetCoordinator.markSourceApplied();
    }

    private restoreDesiredSourceAfterReset(allowRetry: boolean): void {
        if (this.destroyed) {
            return;
        }
        const video = this.bindCurrentTechVideo();
        if (!video) {
            if (allowRetry) {
                queueVjsTask(() => this.restoreDesiredSourceAfterReset(false));
            }
            return;
        }

        const source = this.desiredSource;
        if (!source) {
            this.resetCoordinator.markSourceApplied();
            return;
        }
        if (this.mpegTsSession.supports(source)) {
            this.activateSource(source, video);
            return;
        }

        this.player.src(source);
        this.hlsWait.bind(video, source);
        this.controlsBridge?.setSource();
        this.legacyTracks?.bind();
        this.resetCoordinator.markSourceApplied();
    }

    private activateSource(
        source: VideoPlayerSource | null,
        video: HTMLVideoElement
    ): void {
        if (!source) {
            this.resetCoordinator.markSourceApplied();
            return;
        }
        this.controlsBridge?.setSource();
        this.legacyTracks?.bind();
        if (this.mpegTsSession.supports(source)) {
            debugVjsPlayer('Using mpegts.js for TS stream:', source.src);
            this.mpegTsSession.start(source.src, video);
        }
        this.resetCoordinator.markSourceApplied();
    }

    private bindCurrentTechVideo(): HTMLVideoElement | null {
        const video = getVideoJsTechVideo(this.player);
        if (!video) {
            return null;
        }
        this.videoSession.bind(video);
        this.hlsWait.bind(video, this.desiredSource);
        if (this.sharedControls) {
            if (!this.controlsBridge) {
                this.controlsBridge = new VjsPlayerControlsBridge({
                    player: this.player,
                    adapter: this.controlsAdapter,
                    isLive: () => this.options().isLive !== false,
                    showCaptions: () => this.showCaptions(),
                    timeline: () => this.mpegTsSession.timeline(),
                });
                this.controlsBridge.attach(video);
            } else {
                this.controlsBridge.rebind(video);
            }
        }
        return video;
    }

    private initializeLegacyTracks(): void {
        if (this.sharedControls || this.legacyTracks) {
            return;
        }
        this.legacyTracks = new VjsLegacyTracks({
            player: this.player,
            showCaptions: () => this.showCaptions(),
        });
        this.legacyTracks.bind();
    }
}
