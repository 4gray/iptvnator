import { VideoPlayer } from '@iptvnator/shared/interfaces';

const loaders = new Map<VideoPlayer, () => Promise<unknown>>([
    [VideoPlayer.ArtPlayer, () => import('../art-player/art-player.component')],
    [
        VideoPlayer.Html5Player,
        () => import('../html-video-player/html-video-player.component'),
    ],
    [VideoPlayer.VideoJs, () => import('../vjs-player/vjs-player.component')],
]);

export function loadWebPlaybackEngine(player: VideoPlayer) {
    return loaders.get(player)?.();
}

export function loadWebPlaybackEngines() {
    return Promise.all(Array.from(loaders.values(), (load) => load()));
}
