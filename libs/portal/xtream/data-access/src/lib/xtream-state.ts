import type { GlobalSearchResult } from '@iptvnator/shared/interfaces';
import type { XtreamContentItem } from './data-sources/xtream-data-source.interface';

export type ContentType = 'live' | 'vod' | 'series';
export type XtreamCachedContentScope =
    | ContentType
    | 'search'
    | 'recently-added';
export type XtreamContentLoadState = 'idle' | 'loading' | 'ready' | 'error';
export type XtreamContentLoadStateByType = Record<
    ContentType,
    XtreamContentLoadState
>;

export type PortalStatusType =
    | 'active'
    | 'inactive'
    | 'expired'
    | 'unavailable';

export type XtreamContentInitBlockReason =
    | 'cancelled'
    | 'expired'
    | 'inactive'
    | 'unavailable'
    | 'response-too-large'
    | 'movie-list-too-large'
    | 'error';

export type XtreamSearchResultItem = XtreamContentItem | GlobalSearchResult;
