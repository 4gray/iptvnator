import type { PlayerTimeUpdate } from '../playback-history/player-time-update';
import { hasFixedLength } from '../web-video-support/finite-source';
import type { VjsMpegTsSession } from './vjs-mpegts-session';
import {
    getVideoJsTechVideo,
    type VideoJsPlayer,
    type VideoPlayerSource,
} from './vjs-player.types';

/** What Video.js reports on a tick; an MPEG-TS archive has its own clock. */
export function vjsTimeUpdate(
    player: VideoJsPlayer,
    mpegTs: Pick<VjsMpegTsSession, 'timeline' | 'supports'>,
    source: VideoPlayerSource | null
): PlayerTimeUpdate {
    const archive = mpegTs.timeline();
    const duration = archive?.duration() ?? player.duration() ?? 0;
    const buffered = getVideoJsTechVideo(player)?.buffered;
    // Video.js gives a live HLS playlist an infinite duration.
    const finite =
        !!buffered &&
        !mpegTs.supports(source) &&
        hasFixedLength({ duration, buffered });
    return {
        currentTime: archive?.position() ?? player.currentTime() ?? 0,
        duration,
        playing: !player.paused() && !player.seeking(),
        ...(finite ? { finiteSource: true } : {}),
    };
}
