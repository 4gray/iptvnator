import type { VideoFitMode } from '../player-controls/video-fit';
import {
    DestroyRef,
    Injectable,
    Signal,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import {
    EmbeddedMpvSupport,
    RecordingStartMetadata,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { injectTranslationTick } from '@iptvnator/services/translation-tick';
import { PlayerPictureStore } from '@iptvnator/services/player-picture';
import {
    DEFAULT_ASPECT_PRESETS,
    DEFAULT_PLAYER_CAPABILITIES,
    DEFAULT_SPEED_PRESETS,
    createEmptyControlsState,
} from '../player-controls/player-controls-defaults';
import {
    PlayerController,
    PlayerControlsCapabilities,
    PlayerControlsCommands,
    PlayerControlsState,
} from '../player-controls/player-controls.model';
import type { PlayerStreamStatsSource } from '../player-controls/player-stream-stats.model';
import { SeriesPlaybackNavigation } from '../portal-inline-player/series-playback-navigation';
import {
    audioTrackLabel,
    readStoredVolume,
    subtitleTrackLabel,
} from './embedded-mpv-format.utils';
import { resolveRecordingFeedback } from './embedded-mpv-controls-recording-feedback';
import { EmbeddedMpvControlsRecording } from './embedded-mpv-controls-recording';
import { mapEmbeddedMpvControlsStatus } from './embedded-mpv-controls-status';
import { EmbeddedMpvSessionController } from './embedded-mpv-session-controller';
import { EmbeddedMpvLiveSubtitles } from './embedded-mpv-live-subtitles';
import { EmbeddedMpvSubtitleSettings } from './embedded-mpv-subtitle-settings';
import { EmbeddedMpvPictureSettings } from './embedded-mpv-picture-settings';
import { toPlayerStreamStats } from './embedded-mpv-stream-stats';
import { EmbeddedMpvLiveEdge } from './embedded-mpv-live-edge';

type VolumeController = Pick<
    EmbeddedMpvSessionController,
    'session' | 'applyVolume'
>;

function subtitleCapabilities(
    capabilities: EmbeddedMpvSupport['capabilities']
): Partial<PlayerControlsCapabilities> {
    return {
        subtitles: capabilities?.subtitles ?? false,
        externalSubtitles: capabilities?.externalSubtitles ?? false,
        subtitleDelay: capabilities?.subtitleDelay ?? false,
        subtitleStyle: capabilities?.subtitleStyle ?? false,
        subtitlePosition: capabilities?.subtitlePosition ?? false,
    };
}

export interface EmbeddedMpvControlsContext {
    readonly videoFit?: {
        mode: Signal<VideoFitMode>;
        available: Signal<boolean>;
        select: (mode: VideoFitMode) => void;
    };
    readonly volumeController?: () => VolumeController;
    readonly volumeCommandsEnabled?: Signal<boolean>;
    readonly playback: Signal<ResolvedPortalPlayback>;
    readonly selectSubtitleTrack?: (trackId: number) => Promise<void>;
    readonly seriesNavigation: Signal<SeriesPlaybackNavigation | null>;
    readonly recordingFolder: Signal<string>;
    /** Channel/EPG snapshot the live host captured for the recording tracker. */
    readonly recordingMetadata?: Signal<RecordingStartMetadata | null>;
}

@Injectable()
export class EmbeddedMpvControlsAdapter implements PlayerController {
    private readonly controller = inject(EmbeddedMpvSessionController);
    private readonly translate = inject(TranslateService);
    private readonly destroyRef = inject(DestroyRef);
    private readonly translationsTick = injectTranslationTick();

    private readonly configuredContext =
        signal<EmbeddedMpvControlsContext | null>(null);
    private readonly volumeController = computed(
        () => this.configuredContext()?.volumeController?.() ?? this.controller
    );
    private readonly playbackIdentity = computed(() => {
        const playback = this.configuredContext()?.playback();
        return playback ? JSON.stringify(playback) : null;
    });
    private readonly recordingPlaybackIdentity = computed(() =>
        this.controller.support()?.engine === 'frame-copy'
            ? this.playbackIdentity()
            : null
    );
    private readonly recordingControls = new EmbeddedMpvControlsRecording(
        this.controller,
        () => this.recordingPlaybackIdentity()
    );
    private readonly recordingActive = computed(
        () =>
            this.controller.support()?.engine === 'frame-copy' &&
            this.controller.session()?.recording?.active === true
    );
    private readonly activeSessionId = computed(
        () => this.controller.session()?.id ?? null
    );
    private readonly subtitleSettings = new EmbeddedMpvSubtitleSettings(
        this.controller
    );
    private readonly liveSubtitles = new EmbeddedMpvLiveSubtitles({
        controller: this.controller,
        isLive: () => {
            const playback = this.configuredContext()?.playback();
            return playback !== undefined && this.isLivePlayback(playback);
        },
        selectEngineTrack: (id) =>
            void (
                this.configuredContext()?.selectSubtitleTrack ??
                this.controller.setSubtitleTrack
            )(id),
    });
    private readonly pictureStore = inject(PlayerPictureStore);
    private readonly pictureSettings = new EmbeddedMpvPictureSettings(
        this.controller,
        this.pictureStore
    );
    private readonly pictureSupported = computed(
        () => this.controller.support()?.capabilities?.pictureAdjust === true
    );
    private readonly recordingTransitionKey = computed(() => {
        const playbackIdentity = this.recordingPlaybackIdentity();
        const sessionId = this.activeSessionId();
        return playbackIdentity === null || sessionId === null
            ? null
            : JSON.stringify([playbackIdentity, sessionId]);
    });
    private readonly recordingTick = signal(Date.now());
    /**
     * A boolean (not the stats object) so a session update that only moves the
     * numbers never invalidates the capability set downstream.
     */
    private readonly hasStreamStats = computed(
        () => toPlayerStreamStats(this.controller.session()) !== null
    );

    private readonly liveEdge = new EmbeddedMpvLiveEdge(
        () => this.controller.session(),
        (delta) => this.controller.seekBy(delta)
    );

    readonly streamStats: PlayerStreamStatsSource = {
        sample: () => toPlayerStreamStats(this.controller.session()),
    };

    readonly capabilities = computed<PlayerControlsCapabilities>(() => {
        const context = this.configuredContext();
        if (!context) {
            return DEFAULT_PLAYER_CAPABILITIES;
        }

        const isLive = this.isLivePlayback(context.playback());
        const optionalCapabilities = this.controller.support()?.capabilities;

        return {
            ...DEFAULT_PLAYER_CAPABILITIES,
            seek: !isLive,
            volume: true,
            audioTracks: true,
            ...subtitleCapabilities(optionalCapabilities),
            playbackSpeed: optionalCapabilities?.playbackSpeed ?? false,
            aspectRatio: optionalCapabilities?.aspectOverride ?? false,
            videoFit: context.videoFit?.available() ?? false,
            recording: optionalCapabilities?.recording ?? false,
            pictureInPicture: false,
            fullscreen: true,
            seriesNavigation: !isLive && context.seriesNavigation() !== null,
            streamStats: this.hasStreamStats(),
            liveEdge: isLive && this.liveEdge.supported(),
            pictureAdjust: this.pictureSupported(),
        };
    });

    readonly state = computed<PlayerControlsState>(() => {
        const context = this.configuredContext();
        if (!context) {
            return createEmptyControlsState();
        }

        this.translationsTick();
        const support = this.controller.support();
        const session = this.controller.session();
        const playback = context.playback();
        const isLive = this.isLivePlayback(playback);
        const durationSeconds = isLive
            ? null
            : (session?.durationSeconds ?? null);
        const seriesNavigation = context.seriesNavigation();
        const hasSeriesNavigation = !isLive && seriesNavigation !== null;
        const mappedStatus = mapEmbeddedMpvControlsStatus(
            support,
            session,
            isLive,
            this.translate
        );
        const recording = session?.recording;

        return {
            ...mappedStatus,
            stalled: this.controller.stalled(),
            positionSeconds: Math.max(0, session?.positionSeconds ?? 0),
            durationSeconds,
            isLive,
            canSeek: !isLive && (durationSeconds ?? 0) > 0,
            volume:
                this.volumeController().session()?.volume ?? readStoredVolume(),
            audioTracks: (session?.audioTracks ?? []).map((track, index) => ({
                id: track.id,
                label: audioTrackLabel(track, index, {
                    fallback: this.translate.instant(
                        'EMBEDDED_MPV.PLAYER.AUDIO_TRACK_FALLBACK',
                        { index: index + 1 }
                    ),
                    defaultLabel: this.translate.instant(
                        'EMBEDDED_MPV.PLAYER.TRACK_DEFAULT'
                    ),
                }),
                selected: track.selected,
                language: track.language,
                title: track.title,
            })),
            subtitleTracks: [
                ...(session?.subtitleTracks ?? []).map((track, index) => ({
                    id: track.id,
                    label: subtitleTrackLabel(track, index, {
                        fallback: this.translate.instant(
                            'EMBEDDED_MPV.PLAYER.SUBTITLE_TRACK_FALLBACK',
                            { index: index + 1 }
                        ),
                        defaultLabel: this.translate.instant(
                            'EMBEDDED_MPV.PLAYER.TRACK_DEFAULT'
                        ),
                    }),
                    selected: track.selected,
                    language: track.language,
                    title: track.title,
                })),
                ...this.liveSubtitles.tracks(),
            ],
            subtitlesEnabled:
                (session?.selectedSubtitleTrackId ?? -1) >= 0 ||
                this.liveSubtitles.tracks().some((track) => track.selected),
            subtitleDelaySeconds: this.subtitleSettings.delaySeconds(),
            subtitleStyle: this.subtitleSettings.style(),
            // MPV demuxes one program; no HLS/DASH rendition list is surfaced.
            qualityLevels: [],
            qualityAutoEnabled: true,
            playbackSpeed: session?.playbackSpeed ?? 1,
            speedPresets: DEFAULT_SPEED_PRESETS,
            videoFit: context?.videoFit?.mode() ?? 'original',
            aspectRatio: session?.aspectOverride ?? 'no',
            aspectPresets: DEFAULT_ASPECT_PRESETS,
            recording: {
                active: recording?.active === true,
                elapsedSeconds: this.recordingElapsedSeconds(
                    recording?.startedAt
                ),
                message: resolveRecordingFeedback(
                    this.recordingControls.feedback(),
                    this.translate
                ),
                transitionKey: this.recordingTransitionKey(),
            },
            pictureInPictureActive: false,
            canPictureInPicture: false,
            canPreviousEpisode:
                hasSeriesNavigation && seriesNavigation?.canPrevious === true,
            canNextEpisode:
                hasSeriesNavigation && seriesNavigation?.canNext === true,
            picture: this.pictureStore.values(),
        };
    });

    readonly commands: PlayerControlsCommands = {
        togglePlay: () => void this.controller.togglePaused(),
        seekTo: (seconds) => void this.controller.seekTo(seconds),
        seekBy: (deltaSeconds) => void this.controller.seekBy(deltaSeconds),
        setVolume: (value) => {
            if (this.configuredContext()?.volumeCommandsEnabled?.() !== false)
                void this.volumeController().applyVolume(value);
        },
        setAudioTrack: (id) => void this.controller.setAudioTrack(id),
        setSubtitleTrack: (id) => this.liveSubtitles.select(id),
        addExternalSubtitleFile: () =>
            this.subtitleSettings.addExternalSubtitle(),
        setSubtitleDelay: (seconds) => this.subtitleSettings.setDelay(seconds),
        setSubtitleStyle: (style) => this.subtitleSettings.setStyle(style),
        setQualityLevel: () => undefined,
        setPlaybackSpeed: (speed) => void this.controller.setSpeed(speed),
        setVideoFit: (mode) => this.configuredContext()?.videoFit?.select(mode),
        setAspectRatio: (value) => void this.controller.setAspect(value),
        toggleRecording: () => void this.toggleRecording(),
        togglePictureInPicture: () => undefined,
        jumpToLiveEdge: () => void this.jumpToLiveEdge(),
        setPictureAdjustments: (values, commit) =>
            commit
                ? this.pictureStore.commit(values)
                : this.pictureStore.set(values),
    };

    constructor() {
        effect((onCleanup) => {
            if (!this.recordingActive()) {
                return;
            }

            untracked(() => this.recordingTick.set(Date.now()));
            const intervalId = window.setInterval(
                () => this.recordingTick.set(Date.now()),
                1000
            );
            onCleanup(() => window.clearInterval(intervalId));
        });

        effect(() => {
            const playbackIdentity = this.recordingPlaybackIdentity();
            const sessionId = this.activeSessionId();
            untracked(() =>
                this.recordingControls.syncOwner(playbackIdentity, sessionId)
            );
        });

        // Delay is per-session; the persisted style is re-applied per session.
        effect(() => {
            const sessionId = this.activeSessionId();
            untracked(() => this.subtitleSettings.syncSession(sessionId));
        });

        // One app-wide picture: follow live store changes and new sessions,
        // for both the shared controls and the native-view dock.
        effect(() => {
            const sessionId = this.activeSessionId();
            const values = this.pictureStore.values();
            const supported = this.pictureSupported();
            untracked(() =>
                this.pictureSettings.sync(sessionId, values, supported)
            );
        });

        effect(() => {
            const session = this.controller.session();
            const playbackIdentity = this.recordingPlaybackIdentity();
            untracked(() =>
                this.recordingControls.reconcile(session, playbackIdentity)
            );
        });

        this.destroyRef.onDestroy(() => this.recordingControls.destroy());
    }

    configure(context: EmbeddedMpvControlsContext): void {
        this.configuredContext.set(context);
    }

    private isLivePlayback(playback: ResolvedPortalPlayback): boolean {
        if (typeof playback.isLive === 'boolean') {
            return playback.isLive;
        }
        return !playback.contentInfo;
    }

    /** Returns whether a seek was sent. */
    jumpToLiveEdge(): boolean {
        const playback = this.configuredContext()?.playback();
        return (
            playback !== undefined &&
            this.isLivePlayback(playback) &&
            this.liveEdge.jump()
        );
    }

    private recordingElapsedSeconds(startedAt: string | undefined): number {
        this.recordingTick();
        if (!startedAt) {
            return 0;
        }

        const startedAtMs = Date.parse(startedAt);
        if (!Number.isFinite(startedAtMs)) {
            return 0;
        }

        return Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000));
    }

    private toggleRecording(): void {
        const context = this.configuredContext();
        const support = this.controller.support();
        const session = this.controller.session();
        const playbackIdentity = this.recordingPlaybackIdentity();
        if (
            !context ||
            !session ||
            !playbackIdentity ||
            !support?.supported ||
            support.engine !== 'frame-copy' ||
            support.capabilities?.recording !== true ||
            !this.isLivePlayback(context.playback()) ||
            session?.status === 'error'
        ) {
            return;
        }

        this.recordingControls.toggle({
            folder: context.recordingFolder(),
            playback: context.playback(),
            playbackIdentity,
            session,
            metadata: context.recordingMetadata?.() ?? null,
        });
    }
}
