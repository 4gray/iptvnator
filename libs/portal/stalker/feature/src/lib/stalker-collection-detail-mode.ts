import { stalkerSessionFingerprint } from '@iptvnator/shared/interfaces/stalker-session';
import {
    buildStalkerStateItem,
    toStalkerCategoryId,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import {
    isStalkerInlineSeriesFlag,
    isStalkerSeriesFlag,
} from '@iptvnator/portal/stalker/data-access';
import {
    Playlist,
    StalkerPortalItem,
    stalkerVodCatalog,
} from '@iptvnator/shared/interfaces';

/** Catalog section a collection item is rendered as. */
export type StalkerDetailCategory = 'vod' | 'series';

export interface StalkerCollectionDetailMode {
    category: StalkerDetailCategory;
    selectedContentType: StalkerDetailCategory;
    hasEmbeddedSeries: boolean;
    needsSeriesFetch: boolean;
}

/**
 * Rebuilds the portal row a collection entry points at. A favorite/recent
 * snapshot may be sparse, so the unified item fills in whatever it can.
 */
export function resolveStalkerCollectionItem(
    item: UnifiedCollectionItem
): StalkerPortalItem {
    const uidParts = item.uid.split('::');

    return buildStalkerStateItem(
        item.stalkerItem as StalkerPortalItem | undefined,
        {
            id: item.stalkerId ?? uidParts[uidParts.length - 1] ?? item.uid,
            title: item.name,
            type: item.contentType,
            category_id: item.categoryId,
            poster_url: item.posterUrl ?? item.logo ?? undefined,
        }
    ) as StalkerPortalItem;
}

/**
 * Picks the detail flow a collection item belongs to. Embedded `series[]`
 * snapshots and lazy Ministra VOD `is_series` rows report as series but live
 * in the VOD catalog, so only a portal `/series` row is a regular series.
 *
 * `getUnifiedCollectionDetailNavigation()` in `@iptvnator/portal/shared/util`
 * mirrors this rule — keep the two in sync.
 */
export function resolveStalkerCollectionDetailMode(
    item: UnifiedCollectionItem,
    stalkerItem: StalkerPortalItem
): StalkerCollectionDetailMode {
    const selectedContentType = stalkerVodCatalog(
        stalkerItem,
        item.contentType === 'series' ? 'series' : 'vod'
    );
    const hasEmbeddedSeries =
        selectedContentType === 'vod' &&
        Array.isArray(stalkerItem.series) &&
        stalkerItem.series.length > 0;

    return {
        category: selectedContentType,
        selectedContentType,
        hasEmbeddedSeries,
        needsSeriesFetch:
            selectedContentType === 'vod' &&
            !hasEmbeddedSeries &&
            (isStalkerSeriesFlag(stalkerItem.is_series) ||
                isStalkerInlineSeriesFlag(stalkerItem.series)),
    };
}

/**
 * Normalizes the virtual `series` category to `vod` for items that render as
 * VOD, so the lazy season/episode fetch gated on the VOD content type can run.
 */
export function resolveStalkerCollectionSelectedCategory(
    item: UnifiedCollectionItem,
    stalkerItem: StalkerPortalItem,
    detailMode: StalkerCollectionDetailMode
): string | number {
    const categoryId =
        item.categoryId ??
        (stalkerItem as { category_id?: string | number }).category_id;

    if (
        detailMode.selectedContentType === 'vod' &&
        String(categoryId ?? '').toLowerCase() === 'series'
    ) {
        return 'vod';
    }

    return categoryId ?? toStalkerCategoryId(detailMode.selectedContentType);
}

/** A display refresh must not reset hydrated seasons or an active playback owner. */
export function stalkerCollectionPreparationKey(
    item: UnifiedCollectionItem,
    playlist: Playlist
): string {
    const raw = resolveStalkerCollectionItem(item);
    const mode = resolveStalkerCollectionDetailMode(item, raw);
    return JSON.stringify([
        playlist._id,
        item.uid,
        String(item.stalkerId ?? ''),
        mode.category,
        mode.hasEmbeddedSeries,
        mode.needsSeriesFetch,
        stalkerSessionFingerprint(playlist),
        playlist.userAgent ?? '',
        playlist.referrer ?? '',
        playlist.origin ?? '',
    ]);
}
