import type { PlaybackHistoryGate } from '@iptvnator/playback/data-access';
import { VideoPlayer } from '@iptvnator/shared/interfaces';
import type { EmbeddedMpvPlayerComponent } from '../embedded-mpv-player/embedded-mpv-player.component';
import { PlaybackHistoryConfirmation } from '../playback-history/playback-history-confirmation';
import type { SecondStreamComponent } from '../second-stream/second-stream.component';
import type { WebPlayerViewComponent } from './web-player-view.component';

export function createPlayerHistory(
    gate: PlaybackHistoryGate,
    view: WebPlayerViewComponent
) {
    return new PlaybackHistoryConfirmation({
        gate,
        target: () => ({
            sessionKey: view.playbackSessionKey(),
            streamUrls: [view.streamUrl(), view.playback()?.streamUrl],
        }),
        sourceRevision: () => view.playbackSourceRevisionToken(),
    });
}

/** A floating player can own only a single, working inline stream. */
export function canMinimizePlayer(
    view: Pick<
        WebPlayerViewComponent,
        'selectedPlayer' | 'visiblePlaybackDiagnostic' | 'recoveryPending'
    >,
    embedded?: Pick<
        EmbeddedMpvPlayerComponent,
        'support' | 'session' | 'stalled'
    >,
    companion?: Pick<SecondStreamComponent, 'multiviewOpen'>
): boolean {
    if (
        view.visiblePlaybackDiagnostic() ||
        view.recoveryPending() ||
        companion?.multiviewOpen() ||
        document.pictureInPictureElement
    )
        return false;
    const player = view.selectedPlayer();
    if (player !== VideoPlayer.EmbeddedMpv)
        return player !== VideoPlayer.MPV && player !== VideoPlayer.VLC;
    const support = embedded?.support();
    const session = embedded?.session();
    return (
        support?.supported === true &&
        support.engine === 'frame-copy' &&
        session?.status === 'playing' &&
        !embedded?.stalled() &&
        !session.recording?.active
    );
}
