import { getPlaybackMediaExtensionFromUrl } from '@iptvnator/playback/util';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';

function isSmoothStreamingPath(pathname: string): boolean {
    return /\.ism[l]?(?:\/|$)/i.test(pathname);
}

export function isHlsManifest(pathname: string, extension: string): boolean {
    // IIS Media Services and Azure Media Services can serve HLS from this path.
    return (
        extension === 'm3u8' ||
        extension === 'm3u' ||
        /\.isml?\/manifest\((?:[^,()]+,)*format=m3u8-aapl(?:-v3)?(?:,[^,()]+)*\)$/i.test(
            pathname
        )
    );
}

export function supportsAndroidTvStream(
    playback: ResolvedPortalPlayback
): boolean {
    if (
        playback.requiresFreshStreamUrl ||
        playback.drm ||
        !/^https?:\/\//i.test(playback.streamUrl) ||
        getPlaybackMediaExtensionFromUrl(playback.streamUrl) === 'mpd'
    )
        return false;
    try {
        const { pathname, username, password } = new URL(playback.streamUrl);
        const path = decodeURIComponent(pathname.replace(/\/+$/, ''));
        return (
            !username &&
            !password &&
            !path.toLowerCase().endsWith('.mpd') &&
            (!isSmoothStreamingPath(path) ||
                isHlsManifest(
                    path,
                    getPlaybackMediaExtensionFromUrl(playback.streamUrl)
                ))
        );
    } catch {
        return false;
    }
}
