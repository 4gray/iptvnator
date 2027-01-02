import {
    InlinePlaybackPlayer,
    classifyNativePlaybackIssue,
    classifyVhsPlaybackIssue,
    createPlaybackSourceMetadata,
} from '@iptvnator/playback/util';
import {
    getVideoJsPlaybackCodecs,
    hasActiveVhsSourceHandler,
    type VideoJsPlayer,
    type VideoPlayerSource,
} from './vjs-player.types';

export function createVideoJsPlaybackDiagnostic(
    player: VideoJsPlayer,
    source: VideoPlayerSource | null | undefined,
    video: HTMLVideoElement
) {
    const error = typeof player.error === 'function' ? player.error() : null;
    const metadata = createPlaybackSourceMetadata({
        ...getVideoJsPlaybackCodecs(player),
        url: source?.src ?? video.currentSrc ?? '',
        mimeType: source?.type,
        player: InlinePlaybackPlayer.VideoJs,
    });
    if (!error || !hasActiveVhsSourceHandler(player)) {
        return classifyNativePlaybackIssue(error ?? video.error, metadata);
    }
    // After a failed manifest request, MediaSource can report just code 4.
    // Only read the status of this source's initial playlist. The loader's
    // message and response body can both contain credentials.
    const status =
        error.status ??
        (error.code === 4 && source?.src
            ? initialPlaylistStatus(player, source.src)
            : undefined);
    return classifyVhsPlaybackIssue(
        { code: error.code, status, metadata: error.metadata },
        metadata
    );
}

function initialPlaylistStatus(player: VideoJsPlayer, src: string) {
    try {
        const loader = player.tech({ IWillNotUseThisInPlugins: true })?.vhs
            ?.playlists;
        return loader?.src === src && loader.state === 'HAVE_NOTHING'
            ? loader.error?.status
            : undefined;
    } catch {
        return undefined;
    }
}
