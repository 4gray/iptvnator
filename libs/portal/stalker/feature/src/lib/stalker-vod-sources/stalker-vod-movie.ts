import type { VodMultiSourceMovie } from '@iptvnator/portal/shared/data-access';
import {
    normalizeStalkerEntityId,
    type StalkerSelectedVodItem,
} from '@iptvnator/portal/stalker/data-access';
import {
    extractYear,
    releaseTagYear,
    type VodDetailsItem,
} from '@iptvnator/shared/interfaces';

/** The portal a movie page is on. */
export interface StalkerVodMoviePlaylist {
    readonly id: string;
    readonly name?: string | null;
}

/** A positive number, or null: pins and positions are stored by number. */
function numericContentId(providerId: string): number | null {
    const id = /^\d+$/.test(providerId) ? Number(providerId) : 0;
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** Title and year in the portal's own words, which TMDB may have replaced. */
function statedFacts(info: StalkerSelectedVodItem['info']) {
    const stated = info?.tmdb_provider_info ?? info;
    const title = stated?.name?.trim() || info?.name?.trim() || '';
    return {
        title,
        catalogTitle: info?.listed_name?.trim() || undefined,
        year:
            extractYear(stated?.releasedate) ??
            releaseTagYear(title) ??
            extractYear(info?.releasedate),
    };
}

/**
 * The movie on a Stalker page, as the search for its other copies needs it.
 * Null while nothing is open, and for a movie with an id that is no number.
 */
export function stalkerVodMovie(
    item: VodDetailsItem | null,
    playlist: StalkerVodMoviePlaylist | null | undefined
): VodMultiSourceMovie | null {
    if (item?.type !== 'stalker' || item.playlistId !== playlist?.id) {
        return null;
    }
    const row = item.data as StalkerSelectedVodItem;
    const providerId = normalizeStalkerEntityId(row.id);
    const contentId = numericContentId(providerId);
    const { title, catalogTitle, year } = statedFacts(row.info);
    if (!contentId || !title) {
        return null;
    }

    const { tmdb_id, tmdb_media_type } = row.info;
    // Favorites and history mark a movie without a category "vod".
    const categoryId = row.category_id === 'vod' ? null : row.category_id;
    return {
        playlistId: playlist.id,
        playlistName: playlist.name?.trim() || playlist.id,
        contentId,
        title,
        catalogTitle,
        year,
        tmdbId: tmdb_media_type === 'tv' ? null : tmdb_id,
        stalker: {
            providerId,
            categoryId: categoryId || null,
            item: { ...row },
        },
    };
}
