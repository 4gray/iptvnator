import mpegts from 'mpegts.js';
import {
    InlinePlaybackPlayer,
    type PlaybackDiagnostic,
    classifyMpegTsPlaybackIssue,
    collectPlaybackCodecs,
    createMpegTsPlaybackEvidence,
    createPlaybackSourceMetadata,
    getPlaybackMediaExtensionFromUrl,
} from '@iptvnator/playback/util';

import type { ArchiveSeekSource } from '@iptvnator/shared/interfaces';
import type { WebVideoTimeline } from '../player-controls/web-video-controls.media-helpers';
import { MpegTsArchiveTimeline } from './vjs-mpegts-archive';

export const MPEG_TS_SOURCE_TYPE = 'video/mp2t';

interface VjsDurationPlayer {
    duration(value?: number): unknown;
}

export interface VjsMpegTsSessionConfig {
    player: () => VjsDurationPlayer;
    isLive: () => boolean;
    emitPlaybackIssue: (issue: PlaybackDiagnostic) => void;
    /** Catch-up archive that seeks by reopening the stream. */
    archiveSeek?: () => ArchiveSeekSource | null | undefined;
}

const VOD_DURATION_EVENTS = [
    'durationchange',
    'loadedmetadata',
    'progress',
    'timeupdate',
    'error',
] as const;

export class VjsMpegTsSession {
    private engine: mpegts.Player | null = null;
    private video: HTMLVideoElement | null = null;
    private errorListener: ((...args: unknown[]) => void) | null = null;
    /** True until the player's resume point is applied to a new stream. */
    private resumePending = false;
    private readonly archive = new MpegTsArchiveTimeline({
        source: () =>
            this.engine && !this.config.isLive()
                ? (this.config.archiveSeek?.() ?? null)
                : null,
        video: () => this.video,
        reopen: (url, play) => {
            const video = this.video;
            if (!video) return;
            this.start(url, video, play);
            this.resumePending = false;
        },
    });

    constructor(private readonly config: VjsMpegTsSessionConfig) {}

    /** The archive timeline while one is playing, for the shared controls. */
    timeline(): WebVideoTimeline | null {
        return this.archive.active();
    }

    /**
     * Applies the player's resume point. For an archive it is on the
     * archive clock and applies once per stream the player opened, not
     * again for each reopen a seek causes.
     */
    resumeAt(seconds: number, seekElement: (seconds: number) => void): void {
        const pending = this.resumePending;
        this.resumePending = false;
        const timeline = this.archive.active();
        if (seconds <= 0 || (timeline && !pending)) return;
        if (timeline) timeline.seekTo(seconds);
        else seekElement(seconds);
    }

    /**
     * `type` is the source MIME type the web player view chose. When present
     * it decides, so an engine learned from the response (#1959, #2429)
     * overrides the URL shape; without one the URL decides as before.
     */
    isSupportedSource(url?: string, type?: string): boolean {
        if (!url) {
            return false;
        }
        if (type) {
            return type === MPEG_TS_SOURCE_TYPE && mpegts.isSupported();
        }

        const extension = getPlaybackMediaExtensionFromUrl(url);
        return (extension === 'ts' || !extension) && mpegts.isSupported();
    }

    supports(source?: { src?: string; type?: string } | null): boolean {
        return this.isSupportedSource(source?.src, source?.type);
    }

    start(url: string, video: HTMLVideoElement, play = true): void {
        this.destroy();
        const isLive = this.config.isLive();
        const engine = mpegts.createPlayer({
            type: 'mpegts',
            isLive,
            url,
        });
        this.engine = engine;
        this.video = video;
        this.resumePending = true;
        this.errorListener = (
            type: unknown,
            details: unknown,
            info: unknown
        ) => {
            this.syncDuration();
            this.config.emitPlaybackIssue(
                classifyMpegTsPlaybackIssue(
                    createMpegTsPlaybackEvidence(type, details, info),
                    createPlaybackSourceMetadata({
                        ...collectPlaybackCodecs([engine.mediaInfo ?? {}]),
                        url,
                        mimeType: 'video/mp2t',
                        player: InlinePlaybackPlayer.VideoJs,
                    })
                )
            );
        };

        engine.attachMediaElement(video);
        this.archive.opened(url);
        if (!isLive) {
            this.bindDurationEvents(video);
        }
        engine.on(mpegts.Events.ERROR, this.errorListener);
        engine.load();
        const playResult = play ? engine.play() : undefined;
        if (playResult) {
            void playResult.catch(() => undefined);
        }
    }

    syncDuration(): void {
        if (this.config.isLive() || !this.video) {
            return;
        }

        const duration =
            this.readLastFinitePositiveEnd(this.video.seekable) ??
            this.readLastFinitePositiveEnd(this.video.buffered);
        if (!duration) {
            return;
        }

        const player = this.config.player();
        if (player.duration() !== duration) {
            player.duration(duration);
        }
    }

    destroy(): void {
        this.archive.destroy();
        const video = this.video;
        if (video) {
            for (const eventName of VOD_DURATION_EVENTS) {
                video.removeEventListener(eventName, this.scheduleDurationSync);
            }
        }
        this.video = null;

        const engine = this.engine;
        if (!engine) {
            this.errorListener = null;
            return;
        }

        if (this.errorListener) {
            engine.off(mpegts.Events.ERROR, this.errorListener);
        }
        this.errorListener = null;
        engine.pause();
        engine.unload();
        engine.detachMediaElement();
        engine.destroy();
        this.engine = null;
    }

    private readonly scheduleDurationSync = () => {
        this.syncDuration();
        this.queueMicrotask(() => this.syncDuration());
    };

    private bindDurationEvents(video: HTMLVideoElement): void {
        for (const eventName of VOD_DURATION_EVENTS) {
            video.addEventListener(eventName, this.scheduleDurationSync);
        }
        this.syncDuration();
    }

    private readLastFinitePositiveEnd(ranges: TimeRanges): number | null {
        for (let index = ranges.length - 1; index >= 0; index -= 1) {
            try {
                const end = ranges.end(index);
                if (Number.isFinite(end) && end > 0) {
                    return end;
                }
            } catch {
                continue;
            }
        }
        return null;
    }

    private queueMicrotask(callback: () => void): void {
        if (typeof queueMicrotask === 'function') {
            queueMicrotask(callback);
            return;
        }
        void Promise.resolve().then(callback);
    }
}
