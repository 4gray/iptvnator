import { readMpegTsVideoCodec } from '@iptvnator/playback/util';
import { queueVjsTask } from './vjs-player-setup';
import type { VhsResponseHook, VideoJsPlayer } from './vjs-player.types';

/**
 * Reports an HLS stream that carries HEVC video in MPEG-TS segments (#2601).
 *
 * VHS repackages such segments with mux.js, which knows only H.264 video. It
 * drops an HEVC track without an error, so the sound plays under a black
 * picture. This reads the segments VHS downloads anyway, makes no request of
 * its own, and stops at the first one that names a video codec: a later
 * HEVC variant is VHS's to exclude while the H.264 one keeps playing.
 *
 * The listener lives as long as the player, whose `dispose()` removes it.
 */
export function watchVjsHevcSegments(
    player: VideoJsPlayer,
    onHevc: () => void
): void {
    const watchSource = () => {
        const xhr = player.tech({ IWillNotUseThisInPlugins: true })?.vhs?.xhr;
        const readSegment: VhsResponseHook = (request) => {
            const body = request.response;
            if (!(body instanceof ArrayBuffer)) return;
            const codec = readMpegTsVideoCodec(new Uint8Array(body));
            if (codec === null) return;
            xhr?.offResponse?.(readSegment);
            if (codec === 'hevc') onHevc();
        };
        xhr?.onResponse?.(readSegment);
    };
    // VHS builds a new request function, hooks included, for each source. For
    // the first one it does so inside the tech's constructor, before the
    // player can hand out that tech, hence the queued read.
    player.on('xhr-hooks-ready', () => queueVjsTask(watchSource));
}
