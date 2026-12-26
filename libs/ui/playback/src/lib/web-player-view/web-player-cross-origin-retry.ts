import { signal } from '@angular/core';
import {
    PlaybackDiagnosticCode,
    type PlaybackDiagnostic,
    PlaybackSourceKind,
    resolvePlaybackUrlSourceKind,
} from '@iptvnator/playback/util';
import {
    type ResolvedPortalPlayback,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';

/** What a broken range request looks like; see `PlaybackDiagnosticCode`. */
const RETRYABLE_CODES: ReadonlySet<string> = new Set([
    PlaybackDiagnosticCode.NetworkError,
    PlaybackDiagnosticCode.UnsupportedContainer,
    PlaybackDiagnosticCode.UnknownPlaybackError,
]);

const WEB_PLAYERS: ReadonlySet<VideoPlayer> = new Set([
    VideoPlayer.Html5Player,
    VideoPlayer.VideoJs,
    VideoPlayer.ArtPlayer,
]);

/**
 * Restarts a failed movie or episode once with `crossorigin="anonymous"`.
 *
 * Some providers redirect every request for a file to a different delivery
 * host. Chromium refuses to join byte ranges from two origins in a media
 * element without CORS, so a seek or a resume ends in a network error, and a
 * file whose index sits at its end never starts. With CORS it accepts them.
 *
 * The first attempt never asks for CORS: a host that does not allow it would
 * stop playing. The retry applies per video, stream and engine, and a manual
 * retry of the same video keeps it.
 */
export class WebPlayerCrossOriginRetry {
    private readonly retried = signal<string | null>(null);
    /** The video whose CORS reload a reader asked for, not a failure. */
    private readableKey: string | null = null;
    /** The video that stopped playing with CORS after a reader asked. */
    private refusedKey: string | null = null;
    private readableLost = false;

    constructor(
        private readonly deps: {
            /** The runtime adds missing CORS headers to the selected stream. */
            supported: () => boolean;
            playback: () => ResolvedPortalPlayback;
            isLive: () => boolean;
            sessionKey: () => string;
            player: () => VideoPlayer;
            reload: () => void;
        }
    ) {}

    readonly active = (): boolean => this.retried() === this.key();

    /** `true` when playback restarts and the failure must not be shown. */
    tryRetry(issue: PlaybackDiagnostic): boolean {
        const key = this.key();
        if (this.active() && this.readableKey === key) {
            // The reader's reload cost the playback: back to how it played.
            this.readableKey = null;
            this.refusedKey = key;
            this.readableLost = true;
            this.retried.set(null);
            this.deps.reload();
            return true;
        }
        if (
            this.active() ||
            this.refusedKey === key ||
            !this.allowed() ||
            !RETRYABLE_CODES.has(issue.code) ||
            (issue.httpStatus !== undefined && issue.httpStatus >= 400)
        ) {
            return false;
        }
        this.retried.set(key);
        this.deps.reload();
        return true;
    }

    /**
     * Restarts a playing movie or episode with CORS because something has to
     * read its data (live subtitles listen to the element's sound, which
     * Chromium only hands out for CORS-clean media). `true` when playback
     * restarts; `false` when it already runs with CORS or may not. A video
     * that then fails is started once more without CORS and never asked
     * again.
     */
    reloadReadable(): boolean {
        const key = this.key();
        if (this.active() || !this.allowed() || this.refusedKey === key) {
            return false;
        }
        this.readableKey = key;
        this.retried.set(key);
        this.deps.reload();
        return true;
    }

    /** `true` once after a reader's reload was taken back. */
    takeReadableLost(): boolean {
        const lost = this.readableLost;
        this.readableLost = false;
        return lost;
    }

    private allowed(): boolean {
        const { supported, playback, isLive, player } = this.deps;
        const source = playback();
        return (
            supported() &&
            !isLive() &&
            !source.drm &&
            // A single-use link would already be spent.
            !source.requiresFreshStreamUrl &&
            WEB_PLAYERS.has(player()) &&
            resolvePlaybackUrlSourceKind(
                source.streamUrl,
                source.sourceKind
            ) === PlaybackSourceKind.Native
        );
    }

    private key(): string {
        const { sessionKey, player, playback } = this.deps;
        return JSON.stringify([sessionKey(), player(), playback().streamUrl]);
    }
}
