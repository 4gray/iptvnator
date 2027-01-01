import type { StateSignals, WritableStateSource } from '@ngrx/signals';
import type { CatalogGenreKey } from '@iptvnator/portal/shared/util';
import { ParentalLockService } from '@iptvnator/services';
import {
    type PlaylistMeta,
    type StalkerCatalogGenreText,
} from '@iptvnator/shared/interfaces';
import {
    StalkerCategoryItem,
    StalkerContentItem,
    StalkerItvChannel,
    StalkerVodSource,
} from '../../models';
import {
    ResourceState,
    StalkerCategorySliceContract,
    StalkerContentFeatureStoreContract,
    StalkerContentType,
} from '../stalker-store.contracts';
import { resolveStalkerWithheldCategoryIds } from '../utils';

/**
 * Genre ids withheld from this portal section by visibility or parental locks.
 */
export function withheldStalkerCategoryIds(
    parentalLock: ParentalLockService,
    playlist: PlaylistMeta | undefined,
    contentType: StalkerContentType
): ReadonlySet<string> {
    return resolveStalkerWithheldCategoryIds(
        parentalLock,
        playlist?._id,
        contentType,
        playlist?.hiddenStalkerCategories?.[contentType]
    );
}

/** The genre texts of one list, as the local copy counted them. */
export interface StalkerGenreTexts {
    /** Portal, section and category. */
    scope: string;
    /** The scope plus search, order and visibility. */
    listKey: string;
    texts: readonly StalkerCatalogGenreText[];
}

/**
 * Content/categories/channels feature state.
 */
export interface StalkerContentState {
    categoryPlaylistKey: string | null;
    totalCount: number;
    vodCategories: StalkerCategoryItem[];
    seriesCategories: StalkerCategoryItem[];
    itvCategories: StalkerCategoryItem[];
    radioCategories: StalkerCategoryItem[];
    hasMoreChannels: boolean;
    itvChannels: StalkerItvChannel[];
    /**
     * Who `itvChannels` belong to: the portal AND category they were served
     * for, or `null` while no channels are. Rows lag `selectedCategoryId` —
     * the resource resolves a tick later even when it serves from the
     * full-list cache — so this is the only honest answer to "whose channels
     * are on screen?". Array identity cannot answer it: filtering by `'*'`
     * hands back the cache by reference, and clearing a search replaces the
     * RENDERED list without the source changing at all. The portal is part
     * of the record because a switch keeps the previous portal's rows until
     * its own load lands, and two portals share genre ids.
     */
    itvChannelsSource: { playlistKey: string | null; category: string } | null;
    radioChannels: StalkerItvChannel[];
    paginatedContent: StalkerContentItem[];
    categoryError: unknown;
    contentError: unknown;
    /**
     * A failed append (portal page > 1). Kept separate from `contentError`
     * so already-accumulated pages stay on screen and the grid tail can
     * offer a retry instead of collapsing to the empty state.
     */
    appendError: unknown;
    isContentRetrying: boolean;
    /** Genres of the list on screen; `null` unless the copy serves it. */
    genreTexts: StalkerGenreTexts | null;
    /** The chosen genre and the category it was chosen in. */
    genreChoice: { scope: string; genre: CatalogGenreKey } | null;
}

export const initialContentState: StalkerContentState = {
    categoryPlaylistKey: null,
    totalCount: 0,
    vodCategories: [],
    seriesCategories: [],
    itvCategories: [],
    radioCategories: [],
    hasMoreChannels: false,
    itvChannels: [],
    itvChannelsSource: null,
    radioChannels: [],
    paginatedContent: [],
    categoryError: null,
    contentError: null,
    appendError: null,
    isContentRetrying: false,
    genreTexts: null,
    genreChoice: null,
};

interface StalkerCategoryResponseItem {
    id?: string | number;
    title?: string;
    censored?: string | number;
}

export interface StalkerCategoryResponse {
    error?: unknown;
    js?:
        | StalkerCategoryResponseItem[]
        | { data?: StalkerCategoryResponseItem[]; error?: unknown };
}

export interface StalkerOrderedListResponse {
    js?: {
        data?: StalkerVodSource[];
        total_items?: number;
    };
}

export interface StalkerContentResourceStoreContract extends StalkerContentFeatureStoreContract {
    categoryResource: ResourceState<StalkerCategoryItem[]>;
    getContentResource: ResourceState<StalkerContentItem[]>;
    setPage?(page: number): void;
}

export interface CatalogWindow {
    key: string;
    page: number;
    rows: StalkerContentItem[];
}

export interface CatalogReturn extends CatalogWindow {
    navigationId: number;
    totalCount: number;
    withheldKey: string;
    withheldIds: string[];
}

export function catalogWindowKey(params: {
    currentPlaylist: PlaylistMeta | undefined;
    contentType: StalkerContentType;
    category: string | null | undefined;
    search: string;
    sortBy: string | null;
    genre?: CatalogGenreKey | null;
    visibilityKey: string;
}): string {
    return JSON.stringify([
        stalkerPlaylistKey(params.currentPlaylist),
        params.currentPlaylist?.sourceSyncRevision,
        params.contentType,
        params.category,
        params.search,
        params.sortBy,
        params.genre ?? null,
        params.visibilityKey,
    ]);
}

export function getCategoriesByType(
    store: StalkerCategorySliceContract & {
        categoryPlaylistKey(): string | null;
    },
    contentType: StalkerContentType,
    playlistKey: string | null
): StalkerCategoryItem[] {
    if (store.categoryPlaylistKey() !== playlistKey) return [];
    switch (contentType) {
        case 'vod':
            return store.vodCategories();
        case 'series':
            return store.seriesCategories();
        case 'itv':
            return store.itvCategories();
        case 'radio':
            return store.radioCategories();
    }
}

export function buildCategoryPatch(
    contentType: StalkerContentType,
    categories: StalkerCategoryItem[]
): Partial<StalkerContentState> {
    switch (contentType) {
        case 'vod':
            return { vodCategories: categories };
        case 'series':
            return { seriesCategories: categories };
        case 'itv':
            return { itvCategories: categories };
        case 'radio':
            return { radioCategories: categories };
    }
}

/**
 * The every-item genre. It carries a translation key, not a translated
 * name: the list outlives a runtime language switch, so the views translate
 * the key whenever they render it.
 */
function buildAllCategory(
    contentType: StalkerContentType
): StalkerCategoryItem {
    return {
        category_name: '',
        category_id: '*',
        labelKey:
            contentType === 'radio'
                ? 'PORTALS.ALL_RADIO'
                : 'PORTALS.ALL_CATEGORIES',
    };
}

export function prependAllCategory(
    contentType: StalkerContentType,
    categories: StalkerCategoryItem[]
): StalkerCategoryItem[] {
    const allIndex = categories.findIndex(
        (category) => category.category_name.trim().toLowerCase() === 'all'
    );

    if (allIndex > 0) {
        categories.unshift(categories.splice(allIndex, 1)[0]);
        return categories;
    }

    if (
        allIndex === -1 &&
        categories.length > 0 &&
        !categories.some((category) => String(category.category_id) === '*')
    ) {
        categories.unshift(buildAllCategory(contentType));
    }

    return categories;
}

export function fallbackRadioCategories(): StalkerCategoryItem[] {
    return [buildAllCategory('radio')];
}

/** Stable identity of a Stalker portal inside the content resource. */
export function stalkerPlaylistKey(
    playlist: { _id?: string; portalUrl?: string } | null | undefined
): string | null {
    return playlist?._id ?? playlist?.portalUrl ?? null;
}

export function buildEmptyContentPatch(
    contentType: StalkerContentType,
    error: unknown
): Partial<StalkerContentState> {
    const patch: Partial<StalkerContentState> = {
        totalCount: 0,
        paginatedContent: [],
        contentError: error,
        appendError: null,
    };

    if (contentType === 'itv' || contentType === 'radio') {
        patch.hasMoreChannels = false;
        if (contentType === 'itv') {
            patch.itvChannels = [];
            // The source record describes the rows: cleared rows belong to
            // nobody, or an auto-open handoff for the category these rows
            // CAME from would read the stale marker as proof that its genre
            // is on screen and prepare playback from an empty queue.
            patch.itvChannelsSource = null;
        } else {
            patch.radioChannels = [];
        }
    }

    return patch;
}

/**
 * Portals can shift items between pages while the list is being appended —
 * a duplicate id would render the same card twice and break `track` hints.
 */
export function dedupeContentById(
    items: StalkerContentItem[]
): StalkerContentItem[] {
    const seenIds = new Set<string>();
    return items.filter((item) => {
        const id =
            item.id === undefined || item.id === null ? null : String(item.id);
        if (id === null) {
            return true;
        }
        if (seenIds.has(id)) {
            return false;
        }
        seenIds.add(id);
        return true;
    });
}

/** The store as read-only parts (computed signals) see it. */
export type StalkerContentSignals = StateSignals<StalkerContentState> &
    StalkerContentResourceStoreContract;

/** The store as the with-stalker-content parts see it. */
export type StalkerContentStore = StateSignals<StalkerContentState> &
    WritableStateSource<StalkerContentState> &
    StalkerContentResourceStoreContract;
