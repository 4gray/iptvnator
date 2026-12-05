import { computed, linkedSignal, type Signal } from '@angular/core';
import type {
    PlaybackDiagnostic,
    PlaybackRecommendationTarget,
} from '@iptvnator/playback/util';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import type { AndroidTvPlayback } from './android-tv-playback';
import type {
    PlaybackBinding,
    PlaybackRecoverySession,
} from './playback-recovery-session';
import type { WebPlayerRecoveryController } from './web-player-recovery-controller';
import type { WebPlayerLiveAutoFormat } from './web-player-live-auto-format';

export class WebPlayerRecoveryActions {
    private readonly renewedPlayback =
        linkedSignal<ResolvedPortalPlayback | null>(() => {
            this.options.liveAutoFormat.playback();
            this.options.sessionKey();
            return null;
        });
    readonly webPlayback = computed(
        () => this.renewedPlayback() ?? this.options.liveAutoFormat.playback()
    );
    readonly androidLinkStatus = computed(() => {
        const android = this.options.android();
        if (android.refreshingLink()) return 'LOADING';
        return android.linkFailed() || android.failed() || android.unavailable()
            ? 'PORTALS.PLAYBACK_ERROR'
            : '';
    });

    constructor(
        private readonly options: {
            liveAutoFormat: WebPlayerLiveAutoFormat;
            currentPlayback: () => ResolvedPortalPlayback;
            sessionKey: Signal<string>;
            surface: HTMLElement;
            android: () => AndroidTvPlayback;
            recovery: () => WebPlayerRecoveryController;
            session: PlaybackRecoverySession;
            applySavedEngine: () => void;
            ownsBinding: (binding: PlaybackBinding) => boolean;
            reload: () => void;
        }
    ) {}

    readonly handlePlaybackIssue = (
        issue: PlaybackDiagnostic | null,
        binding: PlaybackBinding
    ): void => {
        if (!this.options.android().suspended())
            this.options.recovery().handlePlaybackIssue(issue, binding);
    };

    readonly handlePlaybackStarted = (binding: PlaybackBinding): void => {
        const { android, recovery, ownsBinding, liveAutoFormat } = this.options;
        if (android().suspended()) return;
        recovery().syncSession();
        if (ownsBinding(binding) && !liveAutoFormat.pending())
            liveAutoFormat.started();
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
            !this.refreshWebLink(switchPlayer)
        )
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

    refreshWebLink(beforeReload?: () => void): boolean {
        const { android, currentPlayback, surface, reload, applySavedEngine } =
            this.options;
        const player = android();
        return (
            player.needsFreshLink(currentPlayback()) &&
            player.refreshWeb(surface, (playback) => {
                beforeReload?.();
                this.renewedPlayback.set(playback);
                applySavedEngine();
                reload();
            })
        );
    }
}
