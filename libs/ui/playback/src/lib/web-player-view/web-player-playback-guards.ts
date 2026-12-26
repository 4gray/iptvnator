import type { PlaybackHistoryGate } from '@iptvnator/playback/data-access';
import { VideoPlayer } from '@iptvnator/shared/interfaces';
import type { EmbeddedMpvPlayerComponent } from '../embedded-mpv-player/embedded-mpv-player.component';
import { PlaybackHistoryConfirmation } from '../playback-history/playback-history-confirmation';
import { isVideoStalled } from '../player-controls/web-video-controls.media-helpers';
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

type EmbeddedPlayer = Pick<
    EmbeddedMpvPlayerComponent,
    'support' | 'session' | 'stalled'
>;

/** A floating player can own only a single, working inline stream. */
export function canMinimizePlayer(
    view: Pick<
        WebPlayerViewComponent,
        | 'selectedPlayer'
        | 'visiblePlaybackDiagnostic'
        | 'recoveryPending'
        | 'resolvedPlayback'
        | 'fullscreenSurface'
        | 'resolvedIsLive'
    >,
    embedded?: EmbeddedPlayer,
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
    if (player !== VideoPlayer.EmbeddedMpv) {
        if (player === VideoPlayer.MPV || player === VideoPlayer.VLC)
            return false;
        // A web engine needs a new connection. Only a movie or episode
        // can be resolved again without its live page and selection.
        const playback = view.resolvedPlayback();
        if (
            playback.requiresFreshStreamUrl &&
            (view.resolvedIsLive() || !playback.contentInfo)
        )
            return false;
        return !isVideoStalled(view.fullscreenSurface.querySelector('video'));
    }
    return canMoveEmbeddedPlayer(embedded);
}

function canMoveEmbeddedPlayer(embedded?: EmbeddedPlayer): boolean {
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
