import { VideoPlayer } from '@iptvnator/shared/interfaces';

export async function prepareWebPlaybackEngine(
    player: VideoPlayer
): Promise<void> {
    // Load the same component modules as the @defer blocks before requesting a short-lived URL.
    switch (player) {
        case VideoPlayer.VideoJs:
            await import('../vjs-player/vjs-player.component');
            break;
        case VideoPlayer.Html5Player:
            await import('../html-video-player/html-video-player.component');
            break;
        case VideoPlayer.ArtPlayer:
            await import('../art-player/art-player.component');
            break;
    }
}
