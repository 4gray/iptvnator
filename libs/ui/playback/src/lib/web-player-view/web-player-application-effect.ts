import {
    effect,
    ElementRef,
    inject,
    untracked,
    type Signal,
    type WritableSignal,
} from '@angular/core';
import { SourcePlaybackStatusService } from '@iptvnator/playback/data-access';
import type { Channel, VideoPlayer } from '@iptvnator/shared/interfaces';
import { startChannelFrameCapture } from '../channel-frame-capture/channel-frame-capture';
import { PlayerFillWindow } from '../player-controls/player-fill-window';
import type { VideoPlayerOptions } from '../vjs-player/vjs-player.types';
import type { PlaybackRecoverySession } from './playback-recovery-session';
import type { WebPlayerApplicationHandoffCoordinator } from './web-player-application-handoff';
import type { createWebPlayerApplicationState } from './web-player-application-state';
import type { WebPlayerRecoveryController } from './web-player-recovery-controller';

export function bindWebPlayerApplication(options: {
    recovery: WebPlayerRecoveryController;
    session: PlaybackRecoverySession;
    handoff: WebPlayerApplicationHandoffCoordinator;
    pending: Signal<boolean>;
    application: ReturnType<typeof createWebPlayerApplicationState>;
    player: Signal<VideoPlayer>;
    reloadToken: Signal<number>;
    channel: WritableSignal<Channel | undefined>;
    vjsOptions: WritableSignal<VideoPlayerOptions | undefined>;
}): void {
    const { recovery, session, handoff, channel, vjsOptions, application } =
        options;
    inject(SourcePlaybackStatusService).track(() =>
        options.pending() ? null : recovery.sourcePlaybackStatus()
    );
    // Runs in the player view's constructor: its host element holds every
    // engine's <video>, so the dashboard cover capture watches it from here.
    startChannelFrameCapture({
        host: inject(ElementRef<HTMLElement>).nativeElement,
        playback: application.playback,
    });
    // The error panel's actions may lead away from the player: show the page.
    inject(PlayerFillWindow).exitWhen(
        () => recovery.visiblePlaybackDiagnostic() !== null
    );
    effect(() => {
        // Session sync can clear a temporary override before we track intent.
        recovery.syncSession();
        if (options.pending()) return;
        void recovery.diagnosticIntentToken();
        const sourceRevision = application.sourceRevision();
        untracked(() => session.syncSourceRevision(sourceRevision));
        const token = application.token();
        const playback = untracked(application.playback);
        const isLive = untracked(application.isLive);
        const selectedPlayer = untracked(options.player);
        const reloadToken = untracked(options.reloadToken);
        channel.set(undefined);
        vjsOptions.set(undefined);
        recovery.clearDiagnostic();
        handoff.apply(
            playback,
            isLive,
            reloadToken,
            selectedPlayer,
            token,
            application.token,
            (next) => {
                const cors = untracked(recovery.crossOriginRetry.active)
                    ? ({ crossOrigin: 'anonymous' } as const)
                    : {};
                channel.set({ ...next.channel, ...cors });
                vjsOptions.set({ ...next.vjsOptions, ...cors });
            }
        );
    });
}
