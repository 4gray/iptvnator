import {
    XtreamCategory,
    XtreamCodeActions,
    XtreamLiveStream,
    XtreamSerieItem,
    XtreamVodStream,
} from '@iptvnator/shared/interfaces';
import { RENDERER_PERFORMANCE_PHASE } from '@iptvnator/shared/logging';
import {
    DbCategoryType,
    XtreamCategoryFromDb,
    XtreamContentItem,
} from '../../data-sources/xtream-data-source.interface';
import {
    ContentType,
    PortalStatusType,
    XtreamContentInitBlockReason,
    XtreamContentLoadStateByType,
} from '../../xtream-state';

const cancelledPlaylistInitializationLockKey = (playlistId: string): string =>
    `xtream-init-cancelled:${playlistId}`;

export const hasCancelledPlaylistInitializationLock = (
    playlistId: string
): boolean => {
    try {
        return (
            localStorage.getItem(
                cancelledPlaylistInitializationLockKey(playlistId)
            ) === 'true'
        );
    } catch {
        return false;
    }
};

export const setCancelledPlaylistInitializationLock = (
    playlistId: string
): void => {
    try {
        localStorage.setItem(
            cancelledPlaylistInitializationLockKey(playlistId),
            'true'
        );
    } catch {
        // Ignore storage write failures; runtime state still carries the block.
    }
};

export const clearCancelledPlaylistInitializationLock = (
    playlistId: string
): void => {
    try {
        localStorage.removeItem(
            cancelledPlaylistInitializationLockKey(playlistId)
        );
    } catch {
        // Ignore storage write failures; retry still clears the in-memory block.
    }
};

/**
 * The first page of a saved movie or series list, read ahead of the list
 * itself. The catalog view shows it until the list has arrived.
 */
interface XtreamCatalogHead {
    readonly playlistId: string;
    readonly type: Exclude<ContentType, 'live'>;
    readonly items: readonly XtreamContentItem[];
    /** Linked policy revision captured before the provisional page read. */
    readonly categorySelectionStamp?: string;
    /** Source verification and personal scope generation for every fast page. */
    readonly categorySelectionOwnerStamp?: string;
}

/**
 * Content state for managing categories and streams
 */
export interface ContentState {
    liveCategories: (XtreamCategory | XtreamCategoryFromDb)[];
    vodCategories: (XtreamCategory | XtreamCategoryFromDb)[];
    vodCategoriesPlaylistId: string | null;
    serialCategories: (XtreamCategory | XtreamCategoryFromDb)[];
    liveStreams: XtreamLiveStream[];
    vodStreams: XtreamVodStream[];
    vodStreamsPlaylistId: string | null;
    serialStreams: XtreamSerieItem[];
    catalogHead: XtreamCatalogHead | null;
    isLoadingCategories: boolean;
    areCategoriesWithheld: boolean;
    isLoadingContent: boolean;
    isImporting: boolean;
    contentLoadStateByType: XtreamContentLoadStateByType;
    isCancellingImport: boolean;
    importCount: number;
    importPhase: string | null;
    itemsToImport: number;
    activeImportContentType: ContentType | null;
    activeImportCurrentCount: number;
    activeImportTotalCount: number;
    activeImportSessionId: string | null;
    activeImportOperationIds: string[];
    isContentInitialized: boolean;
    isPendingRestoreBlocked: boolean;
    contentInitBlockReason: XtreamContentInitBlockReason | null;
}

/**
 * Initial content state
 */
const initialContentLoadStateByType: XtreamContentLoadStateByType = {
    live: 'idle',
    vod: 'idle',
    series: 'idle',
};

export const initialContentState: ContentState = {
    liveCategories: [],
    vodCategories: [],
    vodCategoriesPlaylistId: null,
    serialCategories: [],
    liveStreams: [],
    vodStreams: [],
    vodStreamsPlaylistId: null,
    serialStreams: [],
    catalogHead: null,
    isLoadingCategories: false,
    areCategoriesWithheld: false,
    isLoadingContent: false,
    isImporting: false,
    contentLoadStateByType: { ...initialContentLoadStateByType },
    isCancellingImport: false,
    importCount: 0,
    importPhase: null,
    itemsToImport: 0,
    activeImportContentType: null,
    activeImportCurrentCount: 0,
    activeImportTotalCount: 0,
    activeImportSessionId: null,
    activeImportOperationIds: [],
    isContentInitialized: false,
    isPendingRestoreBlocked: false,
    contentInitBlockReason: null,
};

/** Per-type renderer phases for publishing imported rows. */
export const PUBLISH_PHASE = {
    live: RENDERER_PERFORMANCE_PHASE.XTREAM_PUBLISH_LIVE,
    vod: RENDERER_PERFORMANCE_PHASE.XTREAM_PUBLISH_VOD,
    series: RENDERER_PERFORMANCE_PHASE.XTREAM_PUBLISH_SERIES,
} as const;

/**
 * The open section is read first: its first page waits only for its own
 * type, not for the ones declared before it.
 */
export function openSectionFirst(
    types: readonly ContentType[],
    first: ContentType | undefined
): ContentType[] {
    return [...types].sort((a, b) => Number(b === first) - Number(a === first));
}

export const toDbCategoryType = (type: ContentType): DbCategoryType => {
    switch (type) {
        case 'live':
            return 'live';
        case 'vod':
            return 'movies';
        case 'series':
            return 'series';
    }
};

export const toStreamType = (type: ContentType): 'live' | 'movie' | 'series' =>
    type === 'vod' ? 'movie' : type;

export const asCachedContent = <T>(content: unknown): T[] => content as T[];

export const resolveInitBlockReason = (
    portalStatus: PortalStatusType | null | undefined
): XtreamContentInitBlockReason | null => {
    switch (portalStatus) {
        case 'expired':
        case 'inactive':
        case 'unavailable':
            return portalStatus;
        default:
            return null;
    }
};

export function requestBlockReason(
    error: unknown
): XtreamContentInitBlockReason {
    if (!(error instanceof Error) || !('code' in error)) return 'error';
    if (error.code === 'PROVIDER_RESPONSE_TOO_LARGE')
        return 'response-too-large';
    // The standalone Android backend has a fixed limit, independent of the
    // configurable server limit. Only a failed movie list should name movies.
    if (
        error.code === 'ERR_RESPONSE_TOO_LARGE' &&
        'action' in error &&
        error.action === XtreamCodeActions.GetVodStreams
    )
        return 'movie-list-too-large';
    return 'error';
}

export const createImportAbortError = (): Error => {
    const error = new Error('Xtream import cancelled');
    error.name = 'AbortError';
    return error;
};
