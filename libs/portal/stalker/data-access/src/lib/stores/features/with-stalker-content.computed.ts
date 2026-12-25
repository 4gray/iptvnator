import { computed, type Signal } from '@angular/core';
import { buildGenreTextFacets } from '@iptvnator/portal/shared/util';
import { ParentalLockService } from '@iptvnator/services';
import {
    getStalkerLiveRowGenre,
    STALKER_CATALOG_NEW_CATEGORY_ID,
    type ChannelVisibilityState,
} from '@iptvnator/shared/interfaces';
import type { StalkerCategoryLabel } from '../../stalker-category-label';
import {
    visibleStalkerChannels,
    visibleStalkerGenres,
} from '../../stalker-channel-visibility';
import { StalkerItvCacheService } from '../../stalker-itv-cache.service';
import { withoutWithheldStalkerItems } from '../utils';
import {
    activeStalkerGenre,
    stalkerGenreScope,
} from './with-stalker-content.genres';
import {
    getCategoriesByType,
    StalkerContentSignals,
    stalkerPlaylistKey,
    withheldStalkerCategoryIds,
} from './with-stalker-content.state';

interface ComputedDeps {
    store: StalkerContentSignals;
    itvCache: StalkerItvCacheService;
    parentalLock: ParentalLockService;
    /** Which live channels the user hides in the source on screen. */
    channelVisibility: Signal<ChannelVisibilityState | undefined>;
}

/** Live TV signals: the cached full channel list, counts and ownership. */
export function stalkerItvComputed({
    store,
    itvCache,
    parentalLock,
    channelVisibility,
}: ComputedDeps) {
    /**
     * The whole portal's ITV channel list (all categories) when
     * cached, minus hidden channels and hidden or parental-locked genres.
     * `versionFor` establishes the reactive dependency so this
     * recomputes when the list becomes ready or is refreshed.
     */
    const itvFullChannelList = computed(() => {
        const playlist = store.currentPlaylist();
        itvCache.versionFor(playlist);
        parentalLock.version();
        return visibleStalkerChannels(
            withoutWithheldStalkerItems(
                itvCache.getChannels(playlist) ?? [],
                'itv',
                withheldStalkerCategoryIds(parentalLock, playlist, 'itv')
            ),
            channelVisibility()
        );
    });

    /**
     * Per-genre channel counts for ITV category badges, keyed by
     * numeric `tv_genre_id` (mirrors the Xtream count map). Only
     * populated when the full list is cached. The "All" pseudo
     * category has id `'*'` → `Number('*')` is NaN, and a Map keys
     * NaN by SameValueZero, so the grand total under `NaN` makes the
     * "All" row show every channel. Genres with NO cached channels
     * get no entry at all: adult genres are excluded from
     * `get_all_channels` (with or without a `censored` flag from
     * `get_genres`), so their real count is unknown and the badge
     * is omitted rather than showing a misleading "0".
     */
    const itvCategoryItemCounts = computed(() => {
        const counts = new Map<number, number>();
        const channels = itvFullChannelList();
        for (const channel of channels) {
            const genre = getStalkerLiveRowGenre(channel);
            if (genre === null) continue;
            const genreId = Number(genre);
            if (!Number.isNaN(genreId)) {
                counts.set(genreId, (counts.get(genreId) ?? 0) + 1);
            }
        }
        counts.set(Number.NaN, channels.length);
        return counts;
    });
    // The editor also lists hidden genres and opens behind the PIN when enabled.
    const manageItvCategoryCounts = computed(() => {
        const playlist = store.currentPlaylist();
        itvCache.versionFor(playlist);
        const counts = new Map<string, number>();
        for (const channel of itvCache.getChannels(playlist) ?? []) {
            const id = getStalkerLiveRowGenre(channel);
            if (id !== null) counts.set(id, (counts.get(id) ?? 0) + 1);
        }
        return counts;
    });

    return {
        /** True when the complete ITV channel list is cached, so local search covers all channels. */
        itvFullListActive: computed(() =>
            itvCache.isReady(store.currentPlaylist())
        ),
        itvFullListLoading: computed(() =>
            itvCache.isLoading(store.currentPlaylist())
        ),
        /**
         * The category the channels on screen were served for, but
         * only while they belong to the portal on screen: a switch
         * keeps the previous portal's rows until its own load lands,
         * and two portals share genre ids.
         */
        itvChannelsCategory: computed(() => {
            const source = store.itvChannelsSource();
            return source &&
                source.playlistKey ===
                    stalkerPlaylistKey(store.currentPlaylist())
                ? source.category
                : null;
        }),
        /** True once the portal proved it cannot serve a full list this session. */
        itvFullListUnsupported: computed(() =>
            itvCache.isUnsupported(store.currentPlaylist())
        ),
        itvFullListProgress: computed(() =>
            itvCache.progressOf(store.currentPlaylist())
        ),
        /** Exposes the whole portal's ITV channel list so search can span every channel. */
        itvFullChannelList,
        /** The loaded rows of the selected genre, without hidden channels. */
        visibleItvChannels: computed(() =>
            visibleStalkerChannels(store.itvChannels(), channelVisibility())
        ),
        /**
         * True when the currently selected ITV category can be served
         * from the full-list cache. Censored (adult) genres are usually
         * excluded from `get_all_channels`, so a genre with zero cached
         * channels stays on the legacy paged flow. Use exact provider IDs
         * from the full-list index so age locks and hidden genres
         * agree with the filter used to load the channel list.
         */
        itvSelectedCategoryFromCache: computed(() => {
            const playlist = store.currentPlaylist();
            if (!itvCache.isReady(playlist)) {
                return false;
            }

            const categoryId = store.selectedCategoryId();
            if (!categoryId) {
                return false;
            }
            if (categoryId === '*') {
                return true;
            }

            parentalLock.version();
            return (
                manageItvCategoryCounts().has(categoryId) &&
                !withheldStalkerCategoryIds(parentalLock, playlist, 'itv').has(
                    categoryId
                )
            );
        }),
        itvCategoryItemCounts,
        manageItvCategoryCounts,
    };
}

/** Catalog and genre signals of the selected section. */
export function stalkerCatalogComputed({
    store,
    parentalLock,
    channelVisibility,
}: Omit<ComputedDeps, 'itvCache'>) {
    /** The selected section's genres with the withheld ones removed. */
    const visibleCategoryResource = computed(() => {
        parentalLock.version();
        const contentType = store.selectedContentType();
        const withheld = withheldStalkerCategoryIds(
            parentalLock,
            store.currentPlaylist(),
            contentType
        );
        const allCategories = getCategoriesByType(
            store,
            contentType,
            stalkerPlaylistKey(store.currentPlaylist())
        );
        const categories =
            contentType === 'itv'
                ? visibleStalkerGenres(allCategories, channelVisibility())
                : allCategories;
        return withheld.size === 0
            ? categories
            : categories.filter(
                  (category) => !withheld.has(String(category.category_id))
              );
    });
    /** The selected genre as listed, or undefined (none or unknown). */
    const selectedListedCategory = computed(() => {
        const selectedCategoryId = store.selectedCategoryId();
        if (!selectedCategoryId) {
            return undefined;
        }
        return getCategoriesByType(
            store,
            store.selectedContentType(),
            stalkerPlaylistKey(store.currentPlaylist())
        ).find(
            (item) => String(item.category_id) === String(selectedCategoryId)
        );
    });

    return {
        /**
         * Whether the portal reports more items than the grid has
         * accumulated. Derived from `total_items` versus the actual
         * list length, so it stays correct even when the portal
         * ignores requested page sizes.
         */
        hasMoreContent: computed(
            () => store.paginatedContent().length < store.totalCount()
        ),
        /** Genres of the list on screen; empty unless the copy serves it. */
        genreFacets: computed(() => {
            const genres = store.genreTexts();
            return genres?.scope === stalkerGenreScope(store)
                ? buildGenreTextFacets(genres.texts)
                : [];
        }),
        activeGenre: computed(() => activeStalkerGenre(store)),
        hasContentAppendError: computed(() => store.appendError() !== null),
        getSelectedCategory: computed(() => {
            const categoryId = store.selectedCategoryId();
            // Every item: the view supplies the translated title.
            if (!categoryId) {
                return {
                    id: 0,
                    category_name: '',
                    type: store.selectedContentType(),
                };
            }

            const contentType = store.selectedContentType();
            const categories = getCategoriesByType(
                store,
                contentType,
                stalkerPlaylistKey(store.currentPlaylist())
            );

            return (
                categories.find(
                    (category) =>
                        String(category.category_id) === String(categoryId)
                ) || {
                    category_id: categoryId,
                    category_name: '',
                    type: contentType,
                }
            );
        }),
        /**
         * What the selected genre is called; render it with
         * `stalkerCategoryLabelText`. Empty while none is selected.
         */
        getSelectedCategoryLabel: computed<StalkerCategoryLabel>(() => {
            if (store.selectedCategoryId() === STALKER_CATALOG_NEW_CATEGORY_ID)
                return { name: '', labelKey: 'PORTALS.NEW_TITLES_HEADING' };
            const category = selectedListedCategory();
            return {
                name: category?.category_name ?? '',
                labelKey: category?.labelKey ?? null,
            };
        }),
        getPaginatedContent: computed(() => store.paginatedContent()),
        isPaginatedContentLoading: computed(() =>
            store.getContentResource.isLoading()
        ),
        isPaginatedContentFailed: computed(() => store.contentError()),
        getCategoryResource: visibleCategoryResource,
        /** Every genre of the section, locked ones included (lock dialog). */
        getAllCategoriesForSelectedType: computed(() =>
            getCategoriesByType(
                store,
                store.selectedContentType(),
                stalkerPlaylistKey(store.currentPlaylist())
            )
        ),
        isCategoryResourceLoading: computed(() =>
            store.categoryResource.isLoading()
        ),
        isCategoryResourceFailed: computed(() => store.categoryError()),
    };
}
