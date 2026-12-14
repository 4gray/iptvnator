import {
    DestroyRef,
    Injectable,
    Injector,
    type ProviderToken,
    type Signal,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { RecordingsService } from '@iptvnator/services';
import {
    createEmptyControlsState,
    DEFAULT_ASPECT_PRESETS,
    DEFAULT_PLAYER_CAPABILITIES,
    DEFAULT_SPEED_PRESETS,
} from './player-controls-defaults';
import type {
    PlayerController,
    PlayerControlsCapabilities,
    PlayerControlsCommands,
    PlayerControlsState,
    PlayerSubtitleStyle,
    PlayerTrack,
} from './player-controls.model';
import { WebVideoFitController } from './web-video-fit-controller';
import { WebVideoPictureController } from './web-video-picture-filter';
import { type PlayerPictureAdjustments } from '@iptvnator/shared/interfaces';
import { DEFAULT_PICTURE_ADJUSTMENTS } from '@iptvnator/shared/interfaces/picture-adjustments';
import { DEFAULT_SUBTITLE_STYLE } from './subtitle-style';
import type { SeriesPlaybackNavigation } from '../portal-inline-player/series-playback-navigation';
import {
    applyTrackSelection,
    applyVideoCurrentTime,
    applyVideoSpeed,
    applyVideoVolume,
    hasSeekableRange,
    isVideoStalled,
    mapVideoStatus,
    normalizeVideoDuration,
    readVideoDuration,
    readVideoIsLive,
    readVideoVolume,
    toggleVideoPlay,
    type WebVideoMetadataOptions,
    WEB_VIDEO_EVENTS,
} from './web-video-controls.media-helpers';
import { WebVideoPictureInPictureController } from './web-video-picture-in-picture.controller';
import { WEB_VIDEO_DVR_CONTEXT } from './web-video-controls-dvr.context';
import { WebVideoControlsRecording } from './web-video-controls-recording';
import {
    type WebVideoEngineStats,
    WebVideoStreamStatsSampler,
} from './web-video-stream-stats';

function tryInject<T>(token: ProviderToken<T>): T | null {
    try {
        return inject(token, { optional: true });
    } catch {
        return null;
    }
}

/**
 * Engine-agnostic accessors a web engine injects so the adapter can read/select
 * audio & subtitle tracks without importing hls.js/videojs/artplayer.
 */
export interface WebVideoControlsOptions extends WebVideoMetadataOptions {
    getAudioTracks?: () => PlayerTrack[];
    setAudioTrack?: (id: number) => void | Promise<void>;
    getSubtitleTracks?: () => PlayerTrack[];
    setSubtitleTrack?: (id: number) => void | Promise<void>;
    /** Opens the engine's subtitle file picker; loads + selects the pick. */
    addExternalSubtitleFile?: () => void;
    getSubtitleDelay?: () => number;
    setSubtitleDelay?: (seconds: number) => void | Promise<void>;
    /** Runtime gate for the delay UI (e.g. only once a file is loaded). */
    canAdjustSubtitleDelay?: () => boolean;
    getSubtitleStyle?: () => PlayerSubtitleStyle;
    setSubtitleStyle?: (style: PlayerSubtitleStyle) => void | Promise<void>;
    getQualityLevels?: () => PlayerTrack[];
    setQualityLevel?: (id: number) => void | Promise<void>;
    isAutoQualityEnabled?: () => boolean;
    /**
     * Bitrate/codec/container of the active rendition. Optional: the element
     * itself covers resolution, frame rate, buffer and dropped frames, so an
     * engine without a manifest simply reports fewer rows.
     */
    getEngineStats?: () => WebVideoEngineStats | null;
}

/** The app-wide picture store, as far as the adapter needs it. */
export interface WebVideoPictureSource {
    values: Signal<PlayerPictureAdjustments>;
    set(values: Partial<PlayerPictureAdjustments>): void;
    commit(values: Partial<PlayerPictureAdjustments>): void;
}

interface WebVideoControlsContext {
    fitOwner?: Signal<HTMLElement | null>;
    seriesNavigation: Signal<SeriesPlaybackNavigation | null>;
}

/**
 * Can bridge any `<video>`-backed web engine onto the generic
 * {@link PlayerController} contract using only DOM/video APIs.
 */
@Injectable()
export class WebVideoControlsAdapter implements PlayerController {
    readonly videoFit = new WebVideoFitController();
    private readonly picture = new WebVideoPictureController();
    private readonly pictureSource = signal<WebVideoPictureSource | null>(null);
    private fitOwner: Signal<HTMLElement | null> | null = null;
    private video: HTMLVideoElement | null = null;
    private opts: WebVideoControlsOptions = {};
    private detachFn: (() => void) | null = null;
    private bindingGeneration = 0;

    /** Bumped whenever DOM or engine-specific state must be re-read. */
    private readonly tick = signal(0);
    private readonly injector = tryInject(Injector);
    private readonly destroyRef = this.injector ? tryInject(DestroyRef) : null;
    private readonly recording = new WebVideoControlsRecording(
        this.injector ? tryInject(WEB_VIDEO_DVR_CONTEXT) : null,
        this.injector ? tryInject(RecordingsService) : null,
        this.injector ? tryInject(TranslateService) : null
    );
    private readonly isAttached = computed(() => {
        this.tick();
        return this.video !== null;
    });
    private readonly isCurrentLive = computed(() => {
        this.tick();
        return this.video ? readVideoIsLive(this.video, this.opts) : false;
    });
    /**
     * Pull-based and sampled only while the info popover is open, so the frame
     * counters are read exactly when someone is looking at them.
     */
    readonly streamStats = new WebVideoStreamStatsSampler(
        () => this.video,
        () => this.opts.getEngineStats?.() ?? null
    );
    private readonly pictureInPicture = new WebVideoPictureInPictureController(
        () => ({
            generation: this.bindingGeneration,
            video: this.video,
        }),
        () => this.refresh()
    );
    /**
     * Holds the host-supplied series-navigation signal reactively. Storing the
     * signal itself (rather than a one-time snapshot of its value) means updates
     * the host pushes AFTER {@link setContext} are reflected here.
     */
    private readonly seriesNavigationSource = signal<
        Signal<SeriesPlaybackNavigation | null>
    >(signal(null));
    private readonly seriesNavigation = computed(() =>
        this.seriesNavigationSource()()
    );

    readonly capabilities = computed<PlayerControlsCapabilities>(() => {
        this.tick();
        if (!this.video) {
            return DEFAULT_PLAYER_CAPABILITIES;
        }

        const hasAudioTracks =
            typeof this.opts.setAudioTrack === 'function' &&
            (this.opts.getAudioTracks?.().length ?? 0) > 1;
        const hasSubtitles =
            typeof this.opts.setSubtitleTrack === 'function' &&
            (this.opts.getSubtitleTracks?.().length ?? 0) > 0;
        // Manifest-driven: a single-rendition source advertises no selector.
        const hasQualityLevels =
            typeof this.opts.setQualityLevel === 'function' &&
            (this.opts.getQualityLevels?.().length ?? 0) > 1;
        const isLive = readVideoIsLive(this.video, this.opts);
        const pictureInPicture = this.pictureInPicture.snapshot();
        return {
            ...DEFAULT_PLAYER_CAPABILITIES,
            seek: !isLive,
            volume: true,
            playbackSpeed: true,
            fullscreen: true,
            audioTracks: hasAudioTracks,
            subtitles: hasSubtitles,
            externalSubtitles:
                typeof this.opts.addExternalSubtitleFile === 'function',
            subtitleDelay:
                typeof this.opts.setSubtitleDelay === 'function' &&
                (this.opts.canAdjustSubtitleDelay?.() ?? true),
            subtitleStyle: typeof this.opts.setSubtitleStyle === 'function',
            qualityLevels: hasQualityLevels,
            aspectRatio: false,
            videoFit: true,
            recording: isLive && this.recording.isSupported(),
            pictureInPicture: pictureInPicture.supported,
            seriesNavigation: !isLive && this.seriesNavigation() !== null,
            // The element always knows its own size and frame counters.
            streamStats: true,
            pictureAdjust: this.pictureSource() !== null,
        };
    });

    readonly state = computed<PlayerControlsState>(() => {
        this.tick();
        const video = this.video;
        if (!video) {
            return createEmptyControlsState();
        }

        const isLive = readVideoIsLive(video, this.opts);
        const duration = normalizeVideoDuration(
            readVideoDuration(video, this.opts),
            isLive
        );
        const seriesNav = this.seriesNavigation();
        const seriesNavCapable = !isLive && seriesNav !== null;

        const audioTracks = this.opts.getAudioTracks?.() ?? [];
        const subtitleTracks = this.opts.getSubtitleTracks?.() ?? [];
        const qualityLevels = this.opts.getQualityLevels?.() ?? [];
        const pictureInPicture = this.pictureInPicture.snapshot();

        return {
            status: mapVideoStatus(video),
            statusMessage: '',
            stalled: isVideoStalled(video),
            positionSeconds: Math.max(0, video?.currentTime ?? 0),
            durationSeconds: duration,
            isLive,
            canSeek: !isLive && (duration ?? 0) > 0 && hasSeekableRange(video),
            volume: readVideoVolume(video),
            audioTracks,
            subtitleTracks,
            subtitlesEnabled: subtitleTracks.some((track) => track.selected),
            subtitleDelaySeconds: this.opts.getSubtitleDelay?.() ?? 0,
            subtitleStyle:
                this.opts.getSubtitleStyle?.() ?? DEFAULT_SUBTITLE_STYLE,
            qualityLevels,
            qualityAutoEnabled: this.opts.isAutoQualityEnabled?.() ?? true,
            playbackSpeed: video?.playbackRate ?? 1,
            speedPresets: DEFAULT_SPEED_PRESETS,
            videoFit: this.videoFit.mode(),
            aspectRatio: 'no',
            aspectPresets: DEFAULT_ASPECT_PRESETS,
            recording: this.recording.snapshot(isLive, true),
            pictureInPictureActive: pictureInPicture.active,
            canPictureInPicture: pictureInPicture.canToggle,
            canPreviousEpisode:
                seriesNavCapable && seriesNav?.canPrevious === true,
            canNextEpisode: seriesNavCapable && seriesNav?.canNext === true,
            picture:
                this.pictureSource()?.values() ?? DEFAULT_PICTURE_ADJUSTMENTS,
        };
    });

    readonly commands: PlayerControlsCommands = {
        togglePlay: () => toggleVideoPlay(this.video),
        seekTo: (seconds) =>
            applyVideoCurrentTime(this.video, seconds, () =>
                readVideoDuration(this.video, this.opts)
            ),
        seekBy: (delta) =>
            applyVideoCurrentTime(
                this.video,
                (this.video?.currentTime ?? 0) + delta,
                () => readVideoDuration(this.video, this.opts)
            ),
        setVolume: (value) => applyVideoVolume(this.video, value),
        setAudioTrack: (id) =>
            applyTrackSelection(this.opts.setAudioTrack, id, () =>
                this.refresh()
            ),
        setSubtitleTrack: (id) =>
            applyTrackSelection(this.opts.setSubtitleTrack, id, () =>
                this.refresh()
            ),
        addExternalSubtitleFile: () => {
            try {
                // The picker refreshes through its own callback once the
                // asynchronous file read lands.
                this.opts.addExternalSubtitleFile?.();
            } catch {
                // A failed picker leaves the current tracks untouched.
            }
        },
        setSubtitleDelay: (seconds) =>
            applyTrackSelection(this.opts.setSubtitleDelay, seconds, () =>
                this.refresh()
            ),
        setSubtitleStyle: (style) =>
            applyTrackSelection(this.opts.setSubtitleStyle, style, () =>
                this.refresh()
            ),
        setQualityLevel: (id) =>
            applyTrackSelection(this.opts.setQualityLevel, id, () =>
                this.refresh()
            ),
        setPlaybackSpeed: (speed) => applyVideoSpeed(this.video, speed),
        setVideoFit: (mode) => {
            this.videoFit.setOwner(this.fitOwner?.() ?? null);
            this.videoFit.select(mode);
        },
        setAspectRatio: () => undefined,
        toggleRecording: () =>
            void this.recording.toggle(
                this.isCurrentLive(),
                this.video !== null && mapVideoStatus(this.video) === 'error',
                () => this.video !== null
            ),
        togglePictureInPicture: () => this.pictureInPicture.toggle(),
        jumpToLiveEdge: () => undefined,
        setPictureAdjustments: (values, commit) => {
            const source = this.pictureSource();
            if (commit) source?.commit(values);
            else source?.set(values);
        },
    };

    constructor() {
        if (this.injector) {
            effect(
                (onCleanup) => {
                    if (
                        !this.recording.isActive(
                            this.isCurrentLive(),
                            this.isAttached()
                        )
                    ) {
                        return;
                    }
                    untracked(() => this.recording.syncTick());
                    const intervalId = window.setInterval(
                        () => this.recording.syncTick(),
                        1000
                    );
                    onCleanup(() => window.clearInterval(intervalId));
                },
                { injector: this.injector }
            );
            effect(
                () => {
                    const ownerKey = this.recording.ownerKey();
                    untracked(() => this.recording.syncOwner(ownerKey));
                },
                { injector: this.injector }
            );
            this.destroyRef?.onDestroy(() => this.recording.destroy());
        }
    }

    /** Binds to a `<video>` element and starts maintaining the state signal. */
    attach(video: HTMLVideoElement, opts: WebVideoControlsOptions = {}): void {
        this.detach();
        const generation = this.bindingGeneration;
        this.video = video;
        this.videoFit.setOwner(this.fitOwner?.() ?? null);
        this.videoFit.attach(video);
        this.picture.attach(
            video,
            this.pictureSource()?.values() ?? DEFAULT_PICTURE_ADJUSTMENTS
        );
        this.opts = opts;
        this.streamStats.reset();

        const onEvent = () => {
            if (this.video === video && this.bindingGeneration === generation) {
                this.refresh();
            }
        };
        for (const eventName of WEB_VIDEO_EVENTS) {
            video.addEventListener(eventName, onEvent);
        }
        this.detachFn = () => {
            for (const eventName of WEB_VIDEO_EVENTS) {
                video.removeEventListener(eventName, onEvent);
            }
        };
        // Prime the initial snapshot.
        onEvent();
    }

    /**
     * Invalidates cached state/capabilities after an engine-specific getter
     * changes without emitting a native media event (for example tracks,
     * corrected duration, or live/VOD classification).
     */
    refresh(): void {
        this.videoFit.setOwner(this.fitOwner?.() ?? null);
        this.tick.update((value) => value + 1);
    }

    /** Removes listeners and clears the bound element. Idempotent. */
    detach(): void {
        const previousVideo = this.video;
        this.videoFit.detach();
        this.picture.detach();
        this.bindingGeneration += 1;
        this.detachFn?.();
        this.detachFn = null;
        this.video = null;
        this.opts = {};
        this.streamStats.reset();
        this.pictureInPicture.release(previousVideo);
        this.recording.reset();
        this.refresh();
    }

    /**
     * Connects the app-wide picture store. Hosts call it from an injection
     * context through `injectWebVideoControls`; without it the adapter
     * advertises no picture adjustments.
     */
    setPictureSource(source: WebVideoPictureSource | null): void {
        this.pictureSource.set(source);
    }

    /** Applies picture values to the bound element (store effect). */
    applyPicture(values: PlayerPictureAdjustments): void {
        this.picture.apply(values);
    }

    /** Pushes reactive context (series navigation) used for capability gating. */
    setContext(context: WebVideoControlsContext): void {
        this.seriesNavigationSource.set(context.seriesNavigation);
        this.fitOwner = context.fitOwner ?? null;
    }
}
