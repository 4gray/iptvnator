import { ChannelDrm } from './channel-drm.interface';
import { PlaybackPositionData } from './playback-position.interface';

export interface PlayerContentInfo extends Omit<
    PlaybackPositionData,
    'positionSeconds' | 'durationSeconds' | 'updatedAt'
> {
    playlistId: string;
}

export interface ResolvedPortalPlayback {
    streamUrl: string;
    /** Source for playback status when a programme has no catalog or history entry. */
    sourcePlaylistId?: string;
    /** The provider must resolve a fresh URL before another playback engine opens it. */
    requiresFreshStreamUrl?: boolean;
    /** Source-owner supplied, advertised TS alternative for Xtream live Auto only. */
    liveAutoTsUrl?: string;
    /** Web catch-up only: MPEG-TS archive to switch to when the HLS archive does not start. */
    archiveTsUrl?: string;
    /** Catch-up only: lets an MPEG-TS archive seek by reopening the stream. */
    archiveSeek?: ArchiveSeekSource;
    title: string;
    thumbnail?: string | null;
    isLive?: boolean;
    /**
     * `isLive` is a guess from the URL (M3U). The players may find a fixed
     * length and then treat the stream as VOD; see `FiniteStreamsService`.
     */
    isLiveAssumed?: boolean;
    /** Playlist entry identity, independent of expiring stream URLs. */
    catalogIdentity?: {
        playlistId: string;
        type: 'live' | 'vod';
        id: string | number;
    };
    startTime?: number;
    launchId?: string;
    contentInfo?: PlayerContentInfo;
    headers?: Record<string, string>;
    userAgent?: string;
    referer?: string;
    origin?: string;
    drm?: ChannelDrm;
    /**
     * Engine family learned from the stream's own first bytes after the
     * URL-chosen engine failed to start (#1959, #2429). Overrides the URL
     * shape in every built-in web player; never set by a source owner.
     */
    sourceKind?: PlaybackStreamSourceKind;
}

/**
 * A catch-up archive served as plain MPEG-TS can't be seeked past what is
 * buffered (mpegts.js only seeks FLV with a keyframe index). The provider
 * can serve the same archive from any later start, so the player reopens
 * the stream there: `urls[i]` plays the archive from `i * stepSeconds`
 * to its end. Data only, so the playback stays serializable.
 */
export interface ArchiveSeekSource {
    /** Length of the whole archive window. */
    durationSeconds: number;
    /** Spacing of `urls`; the provider's start granularity (Xtream: 60 s). */
    stepSeconds: number;
    urls: readonly string[];
}

/** Mirrors `PlaybackUrlSourceKind` in `@iptvnator/playback/util`. */
export type PlaybackStreamSourceKind = 'hls' | 'dash' | 'mpegts' | 'native';
