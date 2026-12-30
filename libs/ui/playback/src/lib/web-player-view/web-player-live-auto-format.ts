import {
    afterNextRender,
    computed,
    effect,
    linkedSignal,
    type AfterRenderRef,
    type Injector,
    type Signal,
} from '@angular/core';
import {
    type PlaybackDiagnostic,
    resolvePlaybackUrlSourceKind,
} from '@iptvnator/playback/util';
import { FiniteStreamsService } from '@iptvnator/playback/data-access';
import {
    type ResolvedPortalPlayback,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';

/**
 * How long a web catch-up HLS archive may take to show its first frame
 * before the player switches to the MPEG-TS archive. hls.js and VHS keep
 * retrying segments they may not read (CORS), so a refusal often never
 * becomes an error (#2048).
 */
export const ARCHIVE_HLS_START_TIMEOUT_MS = 12_000;

/**
 * One source-format attempt per mounted logical session, never an engine
 * switch: Xtream live Auto (HLS -> TS on an HTTP error) and web catch-up
 * (HLS archive -> TS archive on any failure or a start timeout).
 */
export class WebPlayerLiveAutoFormat {
    private callback?: AfterRenderRef;
    private destroyed = false;
    private readonly provenFinite = computed(
        () =>
            this.deps.injector
                .get(FiniteStreamsService)
                .durationOf(this.deps.playback()?.streamUrl) !== null
    );
    /**
     * The host's playback, reopened as VOD once a player found a fixed length
     * behind an assumed "live". Every engine then gets the right mode from
     * the start, including Embedded MPV's reconnect rules in the main process.
     */
    private readonly source = computed(() => {
        const playback = this.deps.playback();
        return playback?.isLive && playback.isLiveAssumed && this.provenFinite()
            ? { ...playback, isLive: false }
            : playback;
    });
    // Metadata refreshes reuse the transport revision. The returned ownership
    // value is opaque; URLs/headers remain solely in the canonical source input.
    private readonly origin = linkedSignal({
        source: () => this.source(),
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
        void this.deps.autoEnabled();
        return Symbol();
    });
    private readonly state = linkedSignal({
        source: () => ({ key: this.deps.sessionKey(), origin: this.origin() }),
        computation: (
            source,
            previous?: {
                source: { key: string; origin: symbol };
                value: {
                    attempted: boolean;
                    started: boolean;
                    pending: boolean;
                    useTs: boolean;
                };
            }
        ) => ({
            attempted:
                previous?.source.key === source.key &&
                !!previous.value.attempted,
            started:
                previous?.source.key === source.key && !!previous.value.started,
            pending: false,
            useTs: false,
        }),
    });
    readonly pending = computed(() => this.state().pending);
    private readonly useTs = computed(() => this.state().useTs);
    readonly playback = computed(() => {
        const playback = this.source();
        const tsUrl = playback?.liveAutoTsUrl ?? playback?.archiveTsUrl;
        return this.useTs() && playback && tsUrl
            ? {
                  ...playback,
                  streamUrl: tsUrl,
                  liveAutoTsUrl: undefined,
                  archiveTsUrl: undefined,
              }
            : playback;
    });

    constructor(
        private readonly deps: {
            playback: Signal<ResolvedPortalPlayback | null>;
            sessionKey: Signal<string>;
            player: Signal<VideoPlayer>;
            intent: () => unknown;
            autoEnabled: () => boolean;
            injector: Injector;
        }
    ) {
        effect(
            (onCleanup) => {
                const state = this.state();
                if (
                    state.attempted ||
                    state.started ||
                    !this.archiveEligible(this.source())
                )
                    return;
                const timer = setTimeout(
                    () => this.switchToTs(),
                    ARCHIVE_HLS_START_TIMEOUT_MS
                );
                onCleanup(() => clearTimeout(timer));
            },
            { injector: deps.injector }
        );
    }

    started(): void {
        this.state.update((state) => ({ ...state, started: true }));
    }

    tryFallback(issue: PlaybackDiagnostic): boolean {
        const source = this.source();
        if (this.archiveEligible(source))
            return !isKeyRequestIssue(issue) && this.switchToTs();
        const state = this.state();
        const status = issue.httpStatus;
        if (
            this.destroyed ||
            !this.deps.autoEnabled() ||
            state.attempted ||
            state.started ||
            !this.deps.sessionKey() ||
            !source?.liveAutoTsUrl ||
            source.isLive !== true ||
            source.contentInfo ||
            source.drm ||
            this.deps.player() === VideoPlayer.EmbeddedMpv ||
            resolvePlaybackUrlSourceKind(source.streamUrl) !== 'hls' ||
            resolvePlaybackUrlSourceKind(source.liveAutoTsUrl) !== 'mpegts' ||
            issue.code !== 'network-error' ||
            status === undefined ||
            status < 400 ||
            status > 599 ||
            isKeyRequestIssue(issue)
        )
            return false;
        return this.switchToTs();
    }

    private archiveEligible(source: ResolvedPortalPlayback | null): boolean {
        return (
            !this.destroyed &&
            !!this.deps.sessionKey() &&
            !!source?.archiveTsUrl &&
            source.isLive === false &&
            !source.drm &&
            this.deps.player() !== VideoPlayer.EmbeddedMpv &&
            resolvePlaybackUrlSourceKind(source.streamUrl) === 'hls' &&
            resolvePlaybackUrlSourceKind(source.archiveTsUrl) === 'mpegts'
        );
    }

    private switchToTs(): boolean {
        const state = this.state();
        if (this.destroyed || state.attempted || state.started) return false;
        this.state.set({ ...state, attempted: true, pending: true });
        const origin = this.origin();
        const key = this.deps.sessionKey();
        const intent = this.intent();
        this.callback?.destroy();
        // Render an empty application first. All web transports synchronously destroy
        // their loaders in ngOnDestroy before the TS header handoff may start.
        this.callback = afterNextRender(
            () => {
                this.callback = undefined;
                if (
                    this.destroyed ||
                    origin !== this.origin() ||
                    key !== this.deps.sessionKey()
                )
                    return;
                this.state.update((current) => ({
                    ...current,
                    pending: false,
                    useTs: intent === this.intent(),
                }));
            },
            { injector: this.deps.injector }
        );
        return true;
    }

    destroy(): void {
        this.destroyed = true;
        this.callback?.destroy();
        this.callback = undefined;
    }
}

/** Key/license requests must never cause a format downgrade. */
function isKeyRequestIssue(issue: PlaybackDiagnostic): boolean {
    return (
        !!issue.hls &&
        !['manifest', 'level', 'segment'].includes(issue.hls.stage)
    );
}

export function sameLiveTransport(
    a: ResolvedPortalPlayback | null,
    b: ResolvedPortalPlayback | null
): boolean {
    if (!a || !b) return a === b;
    const headerKeys = new Set([
        ...Object.keys(a.headers ?? {}),
        ...Object.keys(b.headers ?? {}),
    ]);
    return (
        a.streamUrl === b.streamUrl &&
        a.liveAutoTsUrl === b.liveAutoTsUrl &&
        a.archiveTsUrl === b.archiveTsUrl &&
        // A corrected guess is the same stream: keep what was learned about it.
        (a.isLiveAssumed || a.isLive) === (b.isLiveAssumed || b.isLive) &&
        a.drm === b.drm &&
        a.contentInfo === b.contentInfo &&
        a.userAgent === b.userAgent &&
        a.referer === b.referer &&
        a.origin === b.origin &&
        [...headerKeys].every((key) => a.headers?.[key] === b.headers?.[key])
    );
}
