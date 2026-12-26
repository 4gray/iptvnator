import {
    getPlaybackMediaExtensionFromUrl,
    PlaybackSourceKind,
    type PlaybackUrlSourceKind,
} from '@iptvnator/playback/util';
import type {
    ArchiveSeekSource,
    Channel,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import type { PlayerMediaTitle } from '../player-controls';

export function resolveWebPlayerPlayback(options: {
    readonly playback: ResolvedPortalPlayback | null;
    readonly streamUrl: string;
    readonly title: string;
    readonly startTime: number;
}): ResolvedPortalPlayback {
    return (
        options.playback ?? {
            streamUrl: options.streamUrl,
            title: options.title || options.streamUrl,
            startTime: options.startTime,
        }
    );
}

export function resolveWebPlayerIsLive(
    playback: ResolvedPortalPlayback
): boolean {
    return typeof playback.isLive === 'boolean'
        ? playback.isLive
        : !playback.contentInfo;
}

export function resolveWebPlayerMediaTitle(
    explicit: PlayerMediaTitle | null,
    playback: ResolvedPortalPlayback
): PlayerMediaTitle | null {
    const artworkUrl = explicit?.artworkUrl ?? playback.thumbnail ?? null;
    if (explicit?.primary?.trim()) {
        return artworkUrl ? { ...explicit, artworkUrl } : explicit;
    }
    const title = playback.title?.trim();
    if (!title || title === playback.streamUrl) {
        return null;
    }
    return artworkUrl
        ? { primary: title, secondary: null, artworkUrl }
        : { primary: title, secondary: null };
}

export function createWebPlayerChannel(
    playback: ResolvedPortalPlayback
): Channel {
    const title = playback.title || playback.streamUrl;
    return {
        id: playback.streamUrl,
        url: playback.streamUrl,
        name: title,
        group: { title: '' },
        tvg: {
            id: '',
            name: title,
            url: '',
            logo: playback.thumbnail ?? '',
            rec: '',
        },
        http: {
            referrer:
                playback.referer ??
                getHeaderValue(playback.headers, 'Referer') ??
                '',
            'user-agent':
                playback.userAgent ??
                getHeaderValue(playback.headers, 'User-Agent') ??
                '',
            origin:
                playback.origin ??
                getHeaderValue(playback.headers, 'Origin') ??
                '',
        },
        radio: 'false',
        drm: playback.drm,
        ...(playback.sourceKind ? { sourceKind: playback.sourceKind } : {}),
    };
}

export function createVideoJsOptions(options: {
    readonly streamUrl: string;
    readonly isLive: boolean;
    readonly reloadToken: number;
    /** Engine learned from the response; wins over the URL shape. */
    readonly sourceKind?: PlaybackUrlSourceKind;
    readonly archiveSeek?: ArchiveSeekSource;
}): {
    readonly isLive: boolean;
    readonly reloadToken: number;
    readonly archiveSeek?: ArchiveSeekSource;
    readonly sources: readonly {
        readonly src: string;
        readonly type: string;
    }[];
} {
    const extension = getPlaybackMediaExtensionFromUrl(options.streamUrl);
    const type = options.sourceKind
        ? VIDEO_JS_SOURCE_TYPES[options.sourceKind]
        : extension === 'm3u' || extension === 'm3u8'
          ? 'application/x-mpegURL'
          : extension === 'ts' || !extension
            ? 'video/mp2t'
            : extension === 'mkv'
              ? 'video/matroska'
              : 'video/mp4';

    return {
        isLive: options.isLive,
        reloadToken: options.reloadToken,
        ...(options.archiveSeek ? { archiveSeek: options.archiveSeek } : {}),
        sources: [{ src: options.streamUrl, type }],
    };
}

const VIDEO_JS_SOURCE_TYPES: Record<PlaybackUrlSourceKind, string> = {
    [PlaybackSourceKind.Hls]: 'application/x-mpegURL',
    [PlaybackSourceKind.Dash]: 'application/dash+xml',
    [PlaybackSourceKind.MpegTs]: 'video/mp2t',
    // The browser sniffs the real container itself; the type only has to
    // keep VHS and mpegts.js away from it.
    [PlaybackSourceKind.Native]: 'video/mp4',
};

function getHeaderValue(
    headers: ResolvedPortalPlayback['headers'] | undefined,
    name: string
): string | undefined {
    if (!headers) {
        return undefined;
    }
    const matchingKey = Object.keys(headers).find(
        (key) => key.toLowerCase() === name.toLowerCase()
    );
    return matchingKey ? headers[matchingKey] : undefined;
}
