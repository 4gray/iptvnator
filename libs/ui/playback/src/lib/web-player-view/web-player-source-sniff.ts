import {
    computed,
    DestroyRef,
    inject,
    Injector,
    linkedSignal,
    type Signal,
} from '@angular/core';
import {
    PLAYBACK_SNIFF_BYTES,
    PlaybackDiagnosticCode,
    type PlaybackDiagnostic,
    type PlaybackUrlSourceKind,
    resolvePlaybackUrlSourceKind,
    sniffPlaybackSourceKind,
} from '@iptvnator/playback/util';
import {
    type ResolvedPortalPlayback,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { STREAM_HEAD_READER } from './stream-head-reader';
import {
    sameLiveTransport,
    type WebPlayerLiveAutoFormat,
} from './web-player-live-auto-format';

/** The format stage this one runs after (Xtream live Auto HLS -> TS). */
export type UpstreamFormatStage = Pick<
    WebPlayerLiveAutoFormat,
    'playback' | 'pending' | 'started' | 'tryFallback'
>;

import type { StreamHeadReader } from './stream-head';

export type { StreamHead, StreamHeadReader } from './stream-head';

/** Failures where the wrong engine is a plausible cause; never network/DRM. */
const SNIFFABLE_CODES: ReadonlySet<string> = new Set([
    PlaybackDiagnosticCode.UnsupportedContainer,
    PlaybackDiagnosticCode.UnknownPlaybackError,
    PlaybackDiagnosticCode.MediaDecodeError,
]);

/**
 * A startup failure that names no cause itself. A confirmed connection limit
 * can stand in for one, and for an engine repeating it; a decode failure or an
 * HTTP status is evidence of its own.
 */
export function isGenericStartupFailure(issue: PlaybackDiagnostic): boolean {
    return (
        issue.httpStatus === undefined &&
        (issue.code === PlaybackDiagnosticCode.UnsupportedContainer ||
            issue.code === PlaybackDiagnosticCode.UnknownPlaybackError)
    );
}

const WEB_PLAYERS: ReadonlySet<VideoPlayer> = new Set([
    VideoPlayer.Html5Player,
    VideoPlayer.VideoJs,
    VideoPlayer.ArtPlayer,
]);

interface SniffState {
    readonly attempted: boolean;
    readonly started: boolean;
    readonly pending: boolean;
    readonly sourceKind: PlaybackUrlSourceKind | null;
}

/**
 * Picks the web engine from the response after the URL-chosen one failed
 * (#1959, #2429).
 *
 * Engines are chosen from the URL shape, and IPTV URLs lie: an extensionless
 * `/live/u/p/1` serving HLS, a `.htm?token` page serving HLS, or a Dispatcharr
 * `?output_format=mp4` channel serving MP4 all reach the wrong engine. The
 * first attempt stays exactly what the URL rule picks, so nothing that plays
 * today changes. Only when it fails before the first frame with a container-
 * shaped error are the stream's first bytes read once; if they name another
 * engine, playback restarts once with that engine; otherwise the original
 * failure is reported unchanged. A URL hint such as
 * `output_format` is never trusted on its own: a Redirect channel declares
 * `mp4` and serves MPEG-TS.
 *
 * The same read can be refused because every connection the provider allows
 * is in use (`StreamHead.connectionLimitReached`). It comes after the failure,
 * so it shows what is available then, not why the first attempt failed; the
 * failure is reported as that limit because a retry would meet it. A decode
 * failure is exempt: that engine was receiving the stream, so its own
 * connection may be the one still counted. A refused read learned nothing
 * about the format, so the next retry or player reads again.
 *
 * It wraps the Xtream live Auto stage, which gets the first say on every
 * failure, so the web player view sees a single format pipeline.
 */
export class WebPlayerSourceSniff {
    private abort?: AbortController;
    private destroyed = false;
    /** The retry or player intent whose read found the stream refused. */
    private refusedIntent?: symbol;
    private readonly readHead: StreamHeadReader | null;
    private readonly injector: Injector;
    private readonly origin = linkedSignal({
        source: () => this.deps.upstream.playback(),
        computation: (
            source,
            previous?: { source: ResolvedPortalPlayback | null; value: symbol }
        ) =>
            previous && sameLiveTransport(source, previous.source)
                ? previous.value
                : Symbol(),
    });
    private readonly intent = computed(() => {
        void this.deps.intent();
        void this.deps.player();
        return Symbol();
    });
    private readonly state = linkedSignal({
        source: () => ({ key: this.deps.sessionKey(), origin: this.origin() }),
        computation: (
            source,
            previous?: {
                source: { key: string; origin: symbol };
                value: SniffState;
            }
        ): SniffState => {
            const same =
                previous?.source.key === source.key &&
                previous.source.origin === source.origin;
            return {
                attempted:
                    previous?.source.key === source.key &&
                    !!previous.value.attempted,
                started:
                    previous?.source.key === source.key &&
                    !!previous.value.started,
                pending: false,
                sourceKind: same ? previous.value.sourceKind : null,
            };
        },
    });
    readonly pending = computed(() => this.state().pending);
    /** True while the live Auto stage keeps the player empty. */
    readonly busy = computed(() => this.deps.upstream.pending());
    readonly sourceKind = computed(() => this.state().sourceKind);
    readonly playback = computed(() => {
        const playback = this.deps.upstream.playback();
        const sourceKind = this.sourceKind();
        return playback && sourceKind ? { ...playback, sourceKind } : playback;
    });

    /** `readHead` and `injector` default to injection (component fields). */
    constructor(
        private readonly deps: {
            upstream: UpstreamFormatStage;
            sessionKey: Signal<string>;
            player: Signal<VideoPlayer>;
            intent: () => unknown;
            readHead?: StreamHeadReader | null;
            injector?: Injector;
        }
    ) {
        this.readHead =
            deps.readHead !== undefined
                ? deps.readHead
                : inject(STREAM_HEAD_READER);
        this.injector = deps.injector ?? inject(Injector);
        this.injector.get(DestroyRef).onDestroy(() => this.destroy());
    }

    /** `tryRecover` bound for the recovery controller. */
    readonly recover = (
        issue: PlaybackDiagnostic,
        reportOriginal: (limit?: PlaybackDiagnostic) => void
    ) => this.tryRecover(issue, reportOriginal);

    started(): void {
        this.deps.upstream.started();
        // A read still pending has nothing left to explain or restart.
        this.abort?.abort();
        this.state.update((state) => ({
            ...state,
            started: true,
            pending: false,
        }));
    }

    /**
     * `true`: the live Auto stage took over. `'deferred'`: the stream is being
     * read; either playback restarts with another engine or
     * `reportOriginal` is called to show this failure after all, or the
     * connection limit the read met instead.
     */
    tryRecover(
        issue: PlaybackDiagnostic,
        reportOriginal: (limit?: PlaybackDiagnostic) => void = () => undefined
    ): boolean | 'deferred' {
        if (this.deps.upstream.tryFallback(issue)) return true;
        const source = this.deps.upstream.playback();
        const state = this.state();
        // Engines repeat their error; the first one is already being handled.
        if (state.pending && !this.destroyed) return 'deferred';
        const readHead = this.readHead;
        if (
            !readHead ||
            this.destroyed ||
            this.spent(state) ||
            state.started ||
            !this.deps.sessionKey() ||
            !source?.streamUrl ||
            source.drm ||
            // A single-use link would be spent by the extra request.
            source.requiresFreshStreamUrl ||
            !WEB_PLAYERS.has(this.deps.player()) ||
            !SNIFFABLE_CODES.has(issue.code) ||
            (issue.httpStatus !== undefined && issue.httpStatus >= 400)
        )
            return false;
        const firstKind = resolvePlaybackUrlSourceKind(
            source.streamUrl,
            state.sourceKind
        );
        this.state.set({ ...state, attempted: true, pending: true });
        this.refusedIntent = undefined;
        const origin = this.origin();
        const key = this.deps.sessionKey();
        const intent = this.intent();
        const abort = new AbortController();
        this.abort?.abort();
        this.abort = abort;
        const current = () =>
            !this.destroyed &&
            !abort.signal.aborted &&
            origin === this.origin() &&
            key === this.deps.sessionKey();
        // The failed engine stays mounted (it has already given up on the
        // stream), so if the bytes name no other engine its own diagnostic is
        // reported as it was, without a second attempt.
        void readHead(source, abort.signal)
            .catch(() => null)
            .then((response) => {
                if (!current()) return;
                const learned = sniffPlaybackSourceKind(
                    response?.head?.subarray(0, PLAYBACK_SNIFF_BYTES),
                    response?.contentType
                );
                const restart =
                    !!learned &&
                    learned !== firstKind &&
                    intent === this.intent();
                this.state.update((value) => ({
                    ...value,
                    pending: false,
                    sourceKind: restart ? learned : value.sourceKind,
                }));
                if (restart) return;
                if (
                    !response?.connectionLimitReached ||
                    !isGenericStartupFailure(issue)
                ) {
                    return reportOriginal();
                }
                this.refusedIntent = intent;
                reportOriginal({
                    ...issue,
                    code: PlaybackDiagnosticCode.NetworkError,
                    httpStatus: 503,
                    connectionLimitReached: true,
                });
            });
        return 'deferred';
    }

    /** The session's one read is used up; a refused one only until a retry. */
    private spent(state: SniffState): boolean {
        return (
            state.attempted &&
            (this.refusedIntent === undefined ||
                this.refusedIntent === this.intent())
        );
    }

    destroy(): void {
        this.destroyed = true;
        this.abort?.abort();
    }
}
