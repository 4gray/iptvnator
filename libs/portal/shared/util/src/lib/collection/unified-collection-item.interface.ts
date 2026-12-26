import type {
    ContentMetadataPatch,
    XtreamFavoriteCatalogStatus,
} from '@iptvnator/shared/interfaces';
/**
 * Unified interface for displaying favorites or recently-viewed items
 * from any source (M3U, Xtream, Stalker) in one list.
 *
 * Extends the previous live-only UnifiedFavoriteChannel to cover
 * all content types: live TV, movies, and series.
 */
import { Channel } from '@iptvnator/shared/interfaces';

export type CollectionSourceType = 'm3u' | 'xtream' | 'stalker';
export type CollectionContentType = 'live' | 'movie' | 'series';

export interface UnifiedCollectionItem {
    /** Unique identifier: `{sourceType}::{playlistId}::{sourceItemId}` */
    uid: string;

    /** Display name */
    name: string;

    /** Content type — determines which tab / layout to use */
    contentType: CollectionContentType;

    /** Source type — determines how to resolve playback */
    sourceType: CollectionSourceType;

    /** Parent playlist ID */
    playlistId: string;

    /** Human-readable playlist name */
    playlistName: string;

    /** Logo / thumbnail URL (live channels) */
    logo?: string | null;

    /** Poster image URL (movies / series) */
    posterUrl?: string | null;

    /** Direct stream URL (M3U channels only) */
    streamUrl?: string;

    /** Stable live-source EPG lookup key */
    tvgId?: string;

    /** Xtream's XMLTV channel id, distinct from its numerical stream id. */
    epgChannelId?: string | null;

    /** M3U playlist channel id used to rehydrate the full channel object */
    channelId?: string;

    /** Radio flag used to preserve the dedicated audio player layout */
    radio?: string;

    /** Full M3U channel metadata used by shared live collection row actions */
    m3uChannel?: Channel;

    /**
     * `updateDate` of the stored playlist `m3uChannel` was read from, `null`
     * when it was never refreshed. Absent: the row does not know, and the
     * channel must be read again before playback.
     */
    m3uUpdateDate?: number | null;

    /** Xtream numeric stream ID */
    xtreamId?: number;

    /** Xtream DB content id — used for reorder / remove IPC */
    contentId?: number;
    /** Durable favorite identity, usable even after its catalog row is gone. */
    favoriteId?: number;
    catalogStatus?: XtreamFavoriteCatalogStatus;
    /** Catalog loading is disabled; saved playback remains permitted. */
    catalogDisabled?: boolean;
    /** Identity of this saved row, even when a provider reuses its typed ID. */
    xtreamIdentity?: Pick<ContentMetadataPatch, 'tmdbId' | 'releaseYear'>;

    /** Whether the Xtream provider has timeshift / archive enabled for this stream */
    tvArchive?: number | null;
    /** Timeshift / archive window in days — passed through as-is, matching
     *  `live-stream-layout.controlledArchiveDays`. */
    tvArchiveDuration?: number | null;

    /** Stalker cmd for stream resolution */
    stalkerId?: string | number;
    stalkerCmd?: string;
    stalkerPortalUrl?: string;
    stalkerMacAddress?: string;

    /** Category ID for VOD/Series navigation */
    categoryId?: string | number;

    /** SQLite category identity when the picker exposes a provider category ID. */
    xtreamCategoryRowId?: number;

    /** Content rating (VOD) */
    rating?: string;

    /** ISO timestamp when added to favorites */
    addedAt?: string;

    /** Display order (favorites) */
    position?: number;

    /** ISO timestamp when viewed (recently-viewed) */
    viewedAt?: string;

    /** Original stalker item for detail navigation */
    stalkerItem?: unknown;
}

/**
 * Build a stable UID string for a unified collection item.
 */
export function buildCollectionUid(
    sourceType: CollectionSourceType,
    playlistId: string,
    sourceItemId: string | number
): string {
    return `${sourceType}::${playlistId}::${sourceItemId}`;
}

export function buildXtreamCollectionUid(
    playlistId: string,
    contentType: CollectionContentType,
    xtreamId: string | number
): string {
    return buildCollectionUid(
        'xtream',
        playlistId,
        `${contentType}:${xtreamId}`
    );
}
