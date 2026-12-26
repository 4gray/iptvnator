import type { WebVideoControlsOptions } from '../player-controls/web-video-controls.adapter';
import type { PlayerTrack } from '../player-controls/player-controls.model';
import type { LiveSubtitleHost } from './live-subtitle-host';
import { LiveSubtitleOverlay } from './live-subtitle-overlay';
import type {
    LiveSubtitleStatus,
    LiveSubtitleView,
} from './live-subtitle-session';

/** Far above the engine and external-file track id spaces. */
export const LIVE_SUBTITLE_TRACK_ID = 900000;
const LIVE_SUBTITLE_TRACK_TITLE = 'iptvnator-live-subtitles';

/** A running live subtitles session, as far as the track needs it. */
export interface LiveSubtitleRun {
    stop(): void;
}

/**
 * What the track asks of the app: whether live subtitles are offered, their
 * texts, and a session for a video. `LiveSubtitlesService` implements it.
 */
export interface LiveSubtitlesPort {
    available(): boolean;
    trackLabel(): string;
    /** The line shown instead of a cue for a status, or `null` for none. */
    describe(status: LiveSubtitleStatus): string | null;
    start(
        video: HTMLVideoElement,
        isLive: () => boolean,
        onView: (view: LiveSubtitleView) => void,
        reloadReadable?: () => boolean
    ): LiveSubtitleRun;
    /**
     * The playback is about to load again for the subtitles' sake: the
     * player that comes back turns them on by itself.
     */
    keepAcrossReload(): void;
    /** `true` once after `keepAcrossReload`, while it is still fresh. */
    takeKept(): boolean;
}

/**
 * Offers live subtitles as one more entry of a web player's subtitle list:
 * picking it turns the engine's own subtitles off and starts a session,
 * picking anything else (or "off") ends it. It wraps the track accessors a
 * web engine hands to the controls adapter, so Video.js, HTML5 and ArtPlayer
 * get it without knowing about it.
 */
export class LiveSubtitleTrack {
    private port: LiveSubtitlesPort | null = null;
    private host: LiveSubtitleHost | null = null;
    private video: HTMLVideoElement | null = null;
    private run: LiveSubtitleRun | null = null;
    private overlay: LiveSubtitleOverlay | null = null;

    constructor(private readonly refresh: () => void) {}

    setPort(
        port: LiveSubtitlesPort | null,
        host: LiveSubtitleHost | null = null
    ): void {
        this.port = port;
        this.host = host;
    }

    /** Binds to the video of a new attachment and returns wrapped accessors. */
    bind(
        video: HTMLVideoElement,
        options: WebVideoControlsOptions
    ): WebVideoControlsOptions {
        this.release();
        this.video = video;
        const port = this.port;
        if (!port) {
            return options;
        }
        if (port.takeKept()) {
            // This player replaces one that was reloaded for the subtitles.
            this.start(port, options);
        }
        return {
            ...options,
            getSubtitleTracks: () => {
                const tracks = options.getSubtitleTracks?.() ?? [];
                return port.available() || this.run
                    ? [...tracks, this.describeTrack(port)]
                    : tracks;
            },
            setSubtitleTrack: (id) => {
                if (id !== LIVE_SUBTITLE_TRACK_ID) {
                    this.stop();
                    return options.setSubtitleTrack?.(id);
                }
                // Engine subtitles off first: two sets of text would overlap.
                const off = options.setSubtitleTrack?.(-1);
                this.start(port, options);
                return off;
            },
        };
    }

    /** Ends the session and forgets the video; safe to call twice. */
    release(): void {
        this.stop();
        this.video = null;
    }

    private describeTrack(port: LiveSubtitlesPort): PlayerTrack {
        return {
            id: LIVE_SUBTITLE_TRACK_ID,
            label: port.trackLabel(),
            // Lets a series find this entry again in its next episode.
            title: LIVE_SUBTITLE_TRACK_TITLE,
            selected: this.run !== null,
        };
    }

    private start(
        port: LiveSubtitlesPort,
        options: WebVideoControlsOptions
    ): void {
        const video = this.video;
        if (!video || this.run) {
            return;
        }
        const overlay = new LiveSubtitleOverlay(video);
        this.overlay = overlay;
        this.run = port.start(
            video,
            () => options.isLive?.() ?? video.duration === Infinity,
            (view) => {
                if (view.status.kind === 'listening') {
                    // Heard on this player: no reload is pending any more.
                    port.takeKept();
                }
                // A held picture stands still: say why, not what was said.
                if (view.text && view.status.kind !== 'holding') {
                    overlay.show(view.text, 'cue');
                } else {
                    overlay.show(port.describe(view.status), 'notice');
                }
            },
            () => {
                const reloading = this.host?.reloadReadable() ?? false;
                if (reloading) {
                    port.keepAcrossReload();
                }
                return reloading;
            }
        );
        this.refresh();
    }

    private stop(): void {
        if (!this.run) {
            return;
        }
        this.run.stop();
        this.run = null;
        this.overlay?.destroy();
        this.overlay = null;
        this.refresh();
    }
}
