import { computed, linkedSignal, type Signal } from '@angular/core';
import {
    InlinePlaybackPlayer,
    type PlaybackDiagnostic,
    type PlaybackRecommendationTarget,
} from '@iptvnator/playback/util';
import type {
    ResolvedPortalPlayback,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import type { AndroidTvPlayback } from './android-tv-playback';
import type {
    PlaybackBinding,
    PlaybackRecoverySession,
} from './playback-recovery-session';
import type { WebPlayerRecoveryController } from './web-player-recovery-controller';
import type { WebPlayerSourceSniff } from './web-player-source-sniff';
import { WebPlayerAudioRelay } from './web-player-audio-relay';
import { prepareWebPlaybackEngine } from './web-player-engine-preparation';
import { toVideoPlayer } from './web-player-recovery-policy';

export class WebPlayerRecoveryActions {
    private readonly renewedPlayback =
        linkedSignal<ResolvedPortalPlayback | null>(() => {
            this.options.formats.playback();
            this.options.sessionKey();
            return null;
        });
    /** Server-side sound conversion, the last stage before the engine. */
    readonly audioRelay = new WebPlayerAudioRelay(
        computed(
            () => this.renewedPlayback() ?? this.options.formats.playback()
        ),
        () => this.options.sessionKey()
    );
    readonly webPlayback = this.audioRelay.playback;
    readonly androidLinkStatus = computed(() => {
        const android = this.options.android();
        if (android.refreshingLink()) return 'LOADING';
        if (android.linkFailed()) return 'PORTALS.PLAYBACK_ERROR';
        return android.failed() || android.unavailable()
            ? 'TWO_STREAMS.PLAY_ERROR'
            : '';
    });

    constructor(
        private readonly options: {
            /** Live Auto and engine sniffing, as one pipeline. */
            formats: Pick<
                WebPlayerSourceSniff,
                'playback' | 'busy' | 'started'
            >;
            currentPlayback: () => ResolvedPortalPlayback;
            sessionKey: Signal<string>;
            surface: HTMLElement;
            android: () => AndroidTvPlayback;
            recovery: () => WebPlayerRecoveryController;
            session: PlaybackRecoverySession;
            requestedSavedEngine: Signal<VideoPlayer>;
            applySavedEngine: (player: VideoPlayer) => void;
            ownsBinding: (binding: PlaybackBinding) => boolean;
            reload: () => void;
        }
    ) {}

    readonly handlePlaybackIssue = (
        issue: PlaybackDiagnostic | null,
        binding: PlaybackBinding
    ): void => {
        if (this.options.android().suspended()) return;
        // A relay that never started gives way to the provider's stream.
        if (
            issue &&
            this.options.ownsBinding(binding) &&
            this.audioRelay.failed()
        )
            return;
        this.options.recovery().handlePlaybackIssue(issue, binding);
    };

    readonly handlePlaybackStarted = (binding: PlaybackBinding): void => {
        const { android, recovery, ownsBinding, formats } = this.options;
        if (android().suspended()) return;
        recovery().syncSession();
        if (!ownsBinding(binding)) return;
        this.audioRelay.started();
        if (!formats.busy()) formats.started();
    };

    readonly requestRecommendedPlayer = (
        target: PlaybackRecommendationTarget
    ): void => {
        if (this.options.android().pending()) return;
        const switchPlayer = () =>
            this.options.recovery().requestRecommendedPlayer(target);
        if (
            target === 'mpv' ||
            target === 'vlc' ||
            !this.refreshWebLink(switchPlayer, target)
        )
            switchPlayer();
    };

    /** Continues this video in the HTML5 player; the saved player stays. */
    readonly switchToHlsJs = (binding: PlaybackBinding): void => {
        const { android, ownsBinding, recovery } = this.options;
        if (android().suspended() || !ownsBinding(binding)) return;
        if (!recovery().canSwitchToHlsJs()) return;
        const switchPlayer = () => recovery().switchToHlsJs(binding);
        if (!this.refreshWebLink(switchPlayer, InlinePlaybackPlayer.Html5))
            switchPlayer();
    };

    readonly returnToWeb = (): void => {
        if (!this.refreshWebLink()) this.options.android().returnToWeb();
    };

    readonly retryPlayback = (binding?: PlaybackBinding): void => {
        if (this.options.android().suspended()) {
            if (!binding) this.returnToWeb();
            return;
        }
        const recovery = this.options.recovery();
        recovery.syncSession();
        if (binding && !this.options.ownsBinding(binding)) return;
        if (this.refreshWebLink()) return;
        // A current engine can remain buffering after an earlier manual retry.
        // Its wait notice is a fresh user action, not a duplicate old callback.
        if (binding) this.options.session.settle(binding);
        recovery.retryPlayback();
    };

    readonly startOver = (): void => {
        if (this.options.android().suspended()) return;
        this.options
            .recovery()
            .startOver(() =>
                this.retryPlayback(
                    this.options.session.activeBinding() ?? undefined
                )
            );
    };

    refreshWebLink(
        beforeReload?: () => void,
        target?: InlinePlaybackPlayer
    ): boolean {
        const { android, currentPlayback, surface, reload, applySavedEngine } =
            this.options;
        const player = android();
        if (!player.needsFreshLink(currentPlayback())) return false;
        const saved = this.options.requestedSavedEngine();
        const temporary =
            target ?? this.options.session.temporaryPlayerOverride();
        return player.refreshWeb(
            surface,
            () =>
                prepareWebPlaybackEngine(
                    temporary ? toVideoPlayer(temporary) : saved
                ),
            (playback) => {
                beforeReload?.();
                this.renewedPlayback.set(playback);
                applySavedEngine(saved);
                reload();
            }
        );
    }
}
