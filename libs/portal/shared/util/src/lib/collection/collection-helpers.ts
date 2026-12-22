import type { XtreamFavoriteCatalogStatus } from '@iptvnator/shared/interfaces';
import { StalkerPortalItem } from '@iptvnator/shared/interfaces';
import { CollectionContentType } from './unified-collection-item.interface';

export interface XtreamFavoriteRow {
    readonly id: number | null;
    readonly category_id: number | null;
    readonly favorite_id?: number;
    readonly catalog_status?: XtreamFavoriteCatalogStatus;
    readonly playlist_id: string;
    readonly playlist_name: string;
    readonly xtream_id: number;
    readonly title: string;
    readonly type: string;
    readonly poster_url?: string | null;
    readonly rating?: string | null;
    readonly tv_archive?: number | null;
    readonly tv_archive_duration?: number | null;
    readonly added_at?: string | null;
    readonly position?: number | null;
}

export function isStalkerItem(
    v: string | StalkerPortalItem
): v is StalkerPortalItem {
    return typeof v !== 'string';
}

export function xtreamContentType(type: string): CollectionContentType {
    if (type === 'movie' || type === 'movies') return 'movie';
    if (type === 'series') return 'series';
    return 'live';
}
