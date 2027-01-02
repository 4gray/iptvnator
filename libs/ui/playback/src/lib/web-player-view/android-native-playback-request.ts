import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import { getPlaybackMediaExtensionFromUrl } from '@iptvnator/playback/util';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import {
    persistVolume,
    readLastAudibleVolume,
    readStoredVolume,
    rememberAudibleVolume,
} from '../player-controls/controls-format.utils';
import { readVideoVolume } from '../player-controls/web-video-controls.media-helpers';

export type AndroidPlaybackWindow = Window & {
    TvShell?: { postMessage(message: string): void };
    iptvnatorAndroidPlaybackEnabled?: boolean;
    iptvnatorAndroidScopedCheckpoints?: boolean;
    /** Experimental stand: 'over' or 'under' plays Media3 inside the page. */
    iptvnatorAndroidInlinePlayback?: string;
};

export function stopAndroidNativePlayback(
    window: AndroidPlaybackWindow | null,
    id: string,
    preserveCheckpoint = false
): void {
    try {
        const command =
            preserveCheckpoint &&
            window?.iptvnatorAndroidScopedCheckpoints === true
                ? 'finishNative'
                : 'stopNative';
        window?.TvShell?.postMessage(JSON.stringify([command, id]));
    } catch {
        // A destroyed document may have already lost access to its bridge.
    }
}

export interface FreshLivePlaybackResolver {
    available(): boolean;
    resolve(): Promise<ResolvedPortalPlayback | null>;
    /** A newer tune can supersede an in-flight link request before replacing its player. */
    selectionRevision?(): number;
}

export function captureAndroidPlaybackVolume(
    surface: HTMLElement,
    previous?: { volume: number; audibleVolume: number } | null
) {
    const video = surface.querySelector('video');
    return {
        volume: video
            ? readVideoVolume(video)
            : (previous?.volume ?? readStoredVolume()),
        audibleVolume:
            video?.volume ||
            previous?.audibleVolume ||
            readLastAudibleVolume() ||
            0.5,
    };
}

export function restoreAndroidWebVolume(session: {
    volume: number;
    audibleVolume: number;
}): void {
    // Shared controls read the persisted volume when they attach to the new engine.
    try {
        persistVolume(session.volume);
    } catch {
        // The engine input still preserves the volume when storage is unavailable.
    }
    rememberAudibleVolume(session.audibleVolume);
}

export function parsePlaybackHttpUrl(
    playback: ResolvedPortalPlayback
): URL | null {
    if (!/^https?:\/\//i.test(playback.streamUrl)) return null;
    try {
        return new URL(playback.streamUrl);
    } catch {
        return null;
    }
}

function isSmoothStreamingPath(pathname: string): boolean {
    return /\.ism[l]?(?:\/|$)/i.test(pathname);
}

function isHlsManifest(pathname: string, extension: string): boolean {
    // IIS Media Services and Azure Media Services can serve HLS from this path.
    return (
        extension === 'm3u8' ||
        extension === 'm3u' ||
        /\.isml?\/manifest\((?:[^,()]+,)*format=m3u8-aapl(?:-v3)?(?:,[^,()]+)*\)$/i.test(
            pathname
        )
    );
}

export function isAndroidNativePlayable(
    playback: ResolvedPortalPlayback
): boolean {
    if (
        playback.drm ||
        getPlaybackMediaExtensionFromUrl(playback.streamUrl) === 'mpd'
    )
        return false;
    const url = parsePlaybackHttpUrl(playback);
    if (!url) return false;
    try {
        const { pathname, username, password } = url;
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

export function createAndroidNativePlaybackMessage(options: {
    playback: ResolvedPortalPlayback;
    live: boolean;
    id: string;
    profile: string;
    personalScope?: PersonalScope;
    startTime: number;
    captions: boolean;
    volume: number;
    audibleVolume: number;
    inline?: readonly (number | string)[] | null;
}): string {
    const {
        playback,
        live,
        id,
        profile,
        personalScope = 'shared',
        startTime,
        captions,
        volume,
        audibleVolume,
        inline,
    } = options;
    const extension = getPlaybackMediaExtensionFromUrl(playback.streamUrl);
    const contentInfo = live ? undefined : playback.contentInfo;
    const headers = { ...playback.headers };
    for (const [key, value] of [
        ['user-agent', playback.userAgent],
        ['referer', playback.referer],
        ['origin', playback.origin],
    ] as const) {
        if (value === undefined) continue;
        for (const name of Object.keys(headers)) {
            if (name.toLowerCase() === key) delete headers[name];
        }
        headers[key] = value;
    }
    return JSON.stringify([
        'playNative',
        id,
        {
            url: playback.streamUrl,
            hls: isHlsManifest(
                decodeURIComponent(new URL(playback.streamUrl).pathname),
                extension
            ),
            live,
            requiresFreshStreamUrl:
                live && playback.requiresFreshStreamUrl === true,
            startTime,
            headers,
            captions,
            volume,
            audibleVolume,
            ...(inline ? { inline } : {}),
            // Only resume metadata crosses this bridge alongside the stream request.
            checkpoint: contentInfo && {
                profile,
                ...(personalScope === 'shared' ? {} : { personalScope }),
                playlistId: contentInfo.playlistId,
                contentXtreamId: contentInfo.contentXtreamId,
                contentType: contentInfo.contentType,
                seriesXtreamId: contentInfo.seriesXtreamId,
                seasonNumber: contentInfo.seasonNumber,
                seasonGroup: contentInfo.nativeCheckpointSeasonGroup,
                episodeNumber: contentInfo.episodeNumber,
                activitySessionId: contentInfo.activitySessionId,
                activityIdentity: contentInfo.activityIdentity,
            },
        },
    ]);
}
