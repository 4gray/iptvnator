import {
    computed,
    signal,
    untracked,
    type Signal,
    type WritableSignal,
} from '@angular/core';
import type { SourcePlaybackStatus } from '@iptvnator/playback/data-access';
import {
    InlinePlaybackPlayer,
    type PlaybackDiagnostic,
    type PlaybackDiagnosticCode,
    type PlaybackFallbackRequest,
    type PlaybackRecommendationTarget,
} from '@iptvnator/playback/util';
import {
    VideoPlayer,
    type EmbeddedMpvSession,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import type { AndroidTvPlayback } from './android-tv-playback';
import { supportsScopedStreamRequests } from './electron-stream-headers.service';
import type { ExternalPlaybackRecoveryCoordinator } from './external-playback-recovery-coordinator';
import type {
    PlaybackBinding,
    PlaybackRecoverySession,
} from './playback-recovery-session';
import type { WebPlayerApplicationHandoffCoordinator } from './web-player-application-handoff';
import type { WebPlayerApplicationToken } from './web-player-application-state';
import { WebPlayerCrossOriginRetry } from './web-player-cross-origin-retry';
import { createWebPlayerRecommendations } from './web-player-recovery-policy';

export interface WebPlayerRecoveryControllerDeps {
    readonly recoverySession: PlaybackRecoverySession;
    readonly externalRecovery: ExternalPlaybackRecoveryCoordinator;
    readonly applicationHandoff: WebPlayerApplicationHandoffCoordinator;
    readonly playbackSessionKey: Signal<string>;
    readonly playback: Signal<ResolvedPortalPlayback | null>;
    readonly streamUrl: Signal<string>;
    readonly startTime: Signal<number>;
    readonly selectedPlayer: Signal<VideoPlayer>;
    readonly reloadToken: WritableSignal<number>;
    readonly playbackApplicationToken: Signal<WebPlayerApplicationToken>;
    readonly android: Pick<
        AndroidTvPlayback,
        | 'suspended'
        | 'pending'
        | 'started'
        | 'failed'
        | 'linkFailed'
        | 'unavailable'
    >;
    readonly embeddedPlayer: () =>
        | {
              session(): Pick<
                  EmbeddedMpvSession,
                  'id' | 'reconnect' | 'status'
              > | null;
              startOver(): void;
          }
        | undefined;
    readonly resolvedPlayback: Signal<ResolvedPortalPlayback>;
    readonly resolvedIsLive: Signal<boolean>;
    readonly playbackExternallyTransferable: Signal<boolean>;
    readonly alternativeSourceCount: () => number;
    readonly managedExternalPlayersAvailable: () => boolean;
    /**
     * Live Auto HLS -> TS (`true`), then a restart with the engine the bytes
     * name (`'deferred'`: `reportOriginal` runs if no restart follows).
     */
    readonly tryFormatRecovery?: (
        issue: PlaybackDiagnostic,
        reportOriginal: () => void
    ) => boolean | 'deferred';
    readonly emitPlaybackFailed: (code: PlaybackDiagnosticCode) => void;
    readonly emitExternalFallbackRequested: (
        request: PlaybackFallbackRequest
    ) => void;
}

/**
 * Owns the web player view's diagnostic/recovery surface: diagnostic
 * ownership, recommended-player switching, retry, and session sync. The
 * component remains the template-facing facade and delegates here.
 */
export class WebPlayerRecoveryController {
    readonly playbackDiagnostic = signal<PlaybackDiagnostic | null>(null);
    // Diagnostic ownership follows raw intent so an old action disappears;
    // the application effect then clears its backing state before handoff.
    // Keep this token opaque: it must never retain playback payload fields.
    readonly diagnosticIntentToken = computed<WebPlayerApplicationToken>(() => {
        if (this.deps.playback() === null) {
            void this.deps.streamUrl();
            void this.deps.startTime();
        }
        void this.deps.selectedPlayer();
        void this.deps.reloadToken();
        return Symbol();
    });
    /** The engine playing now: the saved one, a pinned one or a recovery's. */
    get selectedPlayer(): Signal<VideoPlayer> {
        return this.deps.selectedPlayer;
    }
    private readonly diagnosticOwnerToken =
        signal<WebPlayerApplicationToken | null>(null);
    private readonly playbackState = signal<
        | {
              token: WebPlayerApplicationToken;
              ended: boolean;
              embeddedId?: string;
          }
        | undefined
    >(undefined);
    readonly visiblePlaybackDiagnostic = computed(() =>
        this.deps.selectedPlayer() === VideoPlayer.EmbeddedMpv ||
        this.diagnosticOwnerToken() !== this.diagnosticIntentToken()
            ? null
            : this.playbackDiagnostic()
    );
    readonly recommendations = computed(() => {
        const binding = this.deps.recoverySession.activeBinding();
        const token = this.deps.playbackApplicationToken();
        return createWebPlayerRecommendations({
            diagnostic: this.visiblePlaybackDiagnostic(),
            binding:
                binding && this.deps.applicationHandoff.owns(binding, token)
                    ? binding
                    : null,
            attemptedTargets: this.deps.recoverySession.attemptedTargets(),
            externalStates: this.deps.externalRecovery.states(),
            managedExternalPlayersAvailable:
                this.deps.managedExternalPlayersAvailable(),
            playbackExternallyTransferable:
                this.deps.playbackExternallyTransferable(),
            isLive: this.deps.resolvedIsLive(),
            alternativeSourceCount: this.deps.alternativeSourceCount(),
        });
    });

    readonly crossOriginRetry: WebPlayerCrossOriginRetry;

    constructor(private readonly deps: WebPlayerRecoveryControllerDeps) {
        this.crossOriginRetry = new WebPlayerCrossOriginRetry({
            supported: supportsScopedStreamRequests,
            playback: deps.resolvedPlayback,
            isLive: deps.resolvedIsLive,
            sessionKey: deps.playbackSessionKey,
            player: deps.selectedPlayer,
            reload: () => deps.reloadToken.update((value) => value + 1),
        });
    }

    /** An alternative source owns its own attempt, even on another playlist's route. */
    sourcePlaybackStatus(): SourcePlaybackStatus | null {
        const playback = this.deps.resolvedPlayback();
        const playlistId =
            playback.contentInfo?.playlistId ??
            playback.catalogIdentity?.playlistId ??
            playback.sourcePlaylistId;
        // Media3 suspends the web player without replacing its token.
        const { android } = this.deps;
        if (!playlistId || android.pending()) return null;
        if (android.failed() || android.linkFailed() || android.unavailable()) {
            return { playlistId, result: 'failed' };
        }
        // A successful Media3 recovery keeps the web diagnostic for Back.
        if (android.suspended()) {
            return android.started() ? { playlistId, result: 'started' } : null;
        }
        if (this.deps.selectedPlayer() === VideoPlayer.EmbeddedMpv) {
            return this.embeddedPlaybackStatus(playlistId);
        }
        if (this.visiblePlaybackDiagnostic())
            return { playlistId, result: 'failed' };
        const state = this.playbackState();
        if (
            state?.token !== this.deps.playbackApplicationToken() ||
            state.ended ||
            state.embeddedId
        )
            return null;
        return { playlistId, result: 'started' };
    }

    private embeddedPlaybackStatus(
        playlistId: string
    ): SourcePlaybackStatus | null {
        // The queried child belongs to this application token. MPV may
        // redirect or rewrite its path independently of the source URL.
        const session = this.deps.embeddedPlayer()?.session();
        if (!session || session.reconnect) return null;
        if (
            session.status === 'error' ||
            (session.status === 'ended' && this.deps.resolvedIsLive())
        ) {
            return { playlistId, result: 'failed' };
        }
        return session.status === 'playing' || session.status === 'paused'
            ? { playlistId, result: 'started' }
            : null;
    }

    recordTimeUpdate(
        token: WebPlayerApplicationToken,
        playing?: boolean
    ): boolean {
        const embedded = this.deps.embeddedPlayer()?.session();
        if (embedded?.reconnect) this.recordEnd(token);
        if (!playing || embedded?.reconnect) return false;
        const embeddedId = embedded?.id;
        const state = this.playbackState();
        if (
            state?.token === token &&
            state.embeddedId === embeddedId &&
            !state.ended
        )
            return false;
        this.playbackState.set({ token, ended: false, embeddedId });
        return true;
    }

    recordEnd(token: WebPlayerApplicationToken): void {
        this.playbackState.set({ token, ended: true });
    }

    confirmAndroidStart(): boolean {
        const alreadyStarted = this.hasStartedPlayback();
        this.clearDiagnostic();
        this.playbackState.set({
            token: this.deps.playbackApplicationToken(),
            ended: false,
        });
        return !alreadyStarted;
    }

    readonly hasStartedPlayback = (): boolean => {
        const embedded = this.deps.embeddedPlayer()?.session();
        const token = this.deps.playbackApplicationToken();
        if (embedded?.reconnect) this.recordEnd(token);
        const state = this.playbackState();
        return (
            state?.token === token &&
            state.embeddedId === embedded?.id &&
            !state.ended &&
            !this.visiblePlaybackDiagnostic()
        );
    };

    canRetry(): boolean {
        const state = this.playbackState();
        return (
            (state?.ended &&
                state.token === this.deps.playbackApplicationToken()) ||
            !!this.visiblePlaybackDiagnostic()
        );
    }

    retryFailedPlayback(
        mpv:
            | {
                  isReconnecting(): boolean;
                  isErrored(): boolean;
                  isLiveEnded(): boolean;
                  retry(): void;
              }
            | undefined,
        retryWeb: () => void
    ): boolean {
        if (!mpv) {
            if (!this.canRetry()) return false;
            retryWeb();
        } else {
            if (
                mpv.isReconnecting() ||
                (!mpv.isErrored() && !mpv.isLiveEnded())
            )
                return false;
            this.recordEnd(this.deps.playbackApplicationToken());
            mpv.retry();
        }
        return true;
    }

    handlePlaybackIssue(
        issue: PlaybackDiagnostic | null,
        binding: PlaybackBinding
    ): void {
        const { recoverySession, applicationHandoff } = this.deps;
        this.syncSession();
        if (!recoverySession.accepts(binding)) {
            return;
        }
        if (
            !applicationHandoff.owns(
                binding,
                this.deps.playbackApplicationToken()
            )
        ) {
            applicationHandoff.invalidate();
            recoverySession.clearPlaybackBinding();
            this.clearDiagnostic();
            return;
        }
        if (!issue) {
            recoverySession.settle(binding);
            this.clearDiagnostic();
            return;
        }
        const format = this.deps.tryFormatRecovery?.(issue, () =>
            this.handlePlaybackIssue(issue, binding)
        );
        if (format === 'deferred') {
            return;
        }
        if (format || this.crossOriginRetry.tryRetry(issue)) {
            applicationHandoff.invalidate();
            recoverySession.clearPlaybackBinding();
            this.clearDiagnostic();
            return;
        }
        if (!recoverySession.recordFailure(binding)) {
            return;
        }
        this.diagnosticOwnerToken.set(this.diagnosticIntentToken());
        this.playbackDiagnostic.set(issue);
        this.deps.emitPlaybackFailed(issue.code);
    }

    requestRecommendedPlayer(target: PlaybackRecommendationTarget): void {
        const { recoverySession, externalRecovery } = this.deps;
        const diagnostic = this.visiblePlaybackDiagnostic();
        if (!diagnostic) {
            return;
        }
        const available = this.recommendations().some(
            (item) => item.action === 'player' && item.target === target
        );
        if (!available) {
            if (target !== 'mpv' && target !== 'vlc') {
                recoverySession.recordInlineAttempt(target);
            }
            return;
        }
        if (target === 'mpv' || target === 'vlc') {
            externalRecovery.request(
                target,
                () => recoverySession.recordExternalAttempt(target),
                (trackLaunch) => {
                    if (this.visiblePlaybackDiagnostic() !== diagnostic) {
                        return false;
                    }
                    this.deps.emitExternalFallbackRequested({
                        player: target,
                        playback: this.deps.resolvedPlayback(),
                        diagnostic,
                        trackLaunch,
                    });
                    return true;
                }
            );
            return;
        }
        recoverySession.beginPlayerSwitch(target, this.deps.resolvedIsLive());
    }

    /** False once hls.js has failed here: sound alone beats a switch loop. */
    canSwitchToHlsJs(): boolean {
        return !this.deps.recoverySession
            .attemptedTargets()
            .has(InlinePlaybackPlayer.Html5);
    }

    /**
     * Leaves Video.js for a stream it can only play without its picture
     * (#2601). Video.js counts as attempted, so a later failure of hls.js
     * does not recommend going back to it.
     */
    switchToHlsJs(binding: PlaybackBinding): void {
        const { recoverySession, resolvedIsLive } = this.deps;
        if (!recoverySession.recordFailure(binding)) return;
        this.clearDiagnostic();
        recoverySession.beginPlayerSwitch(
            InlinePlaybackPlayer.Html5,
            resolvedIsLive()
        );
    }

    /** Plays the current movie or episode again from its first second. */
    startOver(retryWeb: () => void): void {
        this.deps.recoverySession.startOver();
        const embedded = this.deps.embeddedPlayer();
        if (embedded) {
            embedded.startOver();
            return;
        }
        retryWeb();
    }

    retryPlayback(): void {
        if (!this.deps.recoverySession.beginRetry()) {
            return;
        }
        this.deps.reloadToken.update((value) => value + 1);
    }

    syncSession(): void {
        const sessionKey = this.deps.playbackSessionKey();
        this.deps.externalRecovery.syncSession(sessionKey);
        if (
            untracked(() => this.deps.recoverySession.syncSession(sessionKey))
        ) {
            this.clearDiagnostic();
        }
    }

    clearDiagnostic(): void {
        this.diagnosticOwnerToken.set(null);
        this.playbackDiagnostic.set(null);
    }
}
