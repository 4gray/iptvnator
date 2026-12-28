import { inject, type OutputEmitterRef } from '@angular/core';
import { FiniteStreamsService } from '@iptvnator/playback/data-access';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import type { PlaybackHistoryConfirmation } from '../playback-history/playback-history-confirmation';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';
import {
    createMiniPlayerSource,
    type MiniPlayerSource,
} from '../mini-player/mini-player-source';
import type { PlaybackRecoverySession } from './playback-recovery-session';
import type { WebPlayerActivity } from './web-player-activity';
import type { PlaybackApplicationOwnership } from './web-player-application-ownership';
import type { WebPlayerApplicationToken } from './web-player-application-state';
import type { WebPlayerRecoveryController } from './web-player-recovery-controller';

interface WebPlayerPlaybackEventDeps {
    readonly recovery: WebPlayerRecoveryController;
    readonly recoverySession: PlaybackRecoverySession;
    readonly activity: WebPlayerActivity;
    readonly history: PlaybackHistoryConfirmation;
    readonly owns: (ownership: PlaybackApplicationOwnership) => boolean;
    readonly playback: () => ResolvedPortalPlayback | null;
    readonly resolvedPlayback: () => ResolvedPortalPlayback;
    readonly isLive: () => boolean;
    readonly startTime: () => number;
    readonly token: () => WebPlayerApplicationToken;
    readonly timeUpdate: OutputEmitterRef<PlayerTimeUpdate>;
    readonly started: OutputEmitterRef<ResolvedPortalPlayback>;
    readonly ended: OutputEmitterRef<void>;
    /** Defaults to the real one, which needs an injection context. */
    readonly miniPlayer?: MiniPlayerSource;
    /** Defaults to the real one, which needs an injection context. */
    readonly finiteStreams?: Pick<FiniteStreamsService, 'report'>;
    readonly canMoveToMiniPlayer?: () => boolean;
}

/** Records and forwards playback events from owned web and Android players. */
export class WebPlayerPlaybackEvents {
    /** Offers the stream to the mini player when the page is left. */
    private readonly miniPlayer: MiniPlayerSource;
    private readonly finiteStreams: Pick<FiniteStreamsService, 'report'>;

    constructor(private readonly deps: WebPlayerPlaybackEventDeps) {
        this.finiteStreams = deps.finiteStreams ?? inject(FiniteStreamsService);
        this.miniPlayer =
            deps.miniPlayer ??
            createMiniPlayerSource(
                () => deps.resolvedPlayback().streamUrl,
                () => deps.recovery.selectedPlayer(),
                deps.canMoveToMiniPlayer,
                deps.token
            );
    }

    readonly webPosition = (
        update: PlayerTimeUpdate,
        ownership: PlaybackApplicationOwnership
    ): void => {
        const { activity, history, owns, playback, recovery, recoverySession } =
            this.deps;
        if (!owns(ownership)) return;
        const { isLive, token } = ownership;
        if (recovery.recordTimeUpdate(token, update.playing)) this.start();
        this.miniPlayer.position(update, isLive);
        const { isLiveAssumed, streamUrl } = this.deps.resolvedPlayback();
        if (isLive && isLiveAssumed && update.finiteSource) {
            this.finiteStreams.report(streamUrl, update.duration);
        }
        history.record(update.currentTime, update.playing);
        if (
            !recoverySession.recordTimeUpdate(
                update,
                isLive,
                this.deps.startTime()
            )
        ) {
            return;
        }
        const position = isLive
            ? update
            : recoverySession.withStartOver(update);
        if (!isLive && !activity.record(playback(), position)) return;
        this.deps.timeUpdate.emit(position);
    };

    readonly webEnded = (
        ownership: PlaybackApplicationOwnership,
        notify = true
    ): void => {
        if (this.deps.owns(ownership)) this.end(ownership.isLive, notify);
    };

    androidStarted(seconds: number, confirm: boolean): void {
        this.deps.history.recordPlayedTime(seconds);
        if (confirm && this.deps.recovery.confirmAndroidStart()) this.start();
    }

    androidPosition(update: PlayerTimeUpdate, replayTime: number): void {
        const { activity, playback, recoverySession, isLive } = this.deps;
        activity.record(playback(), update);
        recoverySession.recordTimeUpdate(
            { ...update, currentTime: replayTime },
            isLive()
        );
        this.deps.timeUpdate.emit(update);
    }

    end(isLive: boolean, notify = true): void {
        if (!isLive) this.deps.activity.finish();
        this.deps.recovery.recordEnd(this.deps.token());
        this.miniPlayer.ended();
        if (notify) this.deps.ended.emit();
    }

    private start(): void {
        // Keep the page's original identity for its listeners. The window
        // must open the working transport, including a recovered URL or kind.
        const resolved = this.deps.resolvedPlayback();
        this.miniPlayer.started(resolved);
        this.deps.started.emit(this.deps.playback() ?? resolved);
    }
}
