import { patchState } from '@ngrx/signals';
import type { CatalogGenreKey } from '@iptvnator/portal/shared/util';
import { DataService, ParentalLockService } from '@iptvnator/services';
import { resetHostConnectivityGuard } from '@iptvnator/services/host-connectivity-reset';
import { StalkerCategoryItem, StalkerItvChannel } from '../../models';
import { StalkerItvCacheService } from '../../stalker-itv-cache.service';
import { StalkerContentType } from '../stalker-store.contracts';
import {
    findStalkerHandoffChannel,
    resolveStalkerWithheldCategoryIds,
} from '../utils';
import { stalkerGenreScope } from './with-stalker-content.genres';
import {
    buildCategoryPatch,
    StalkerContentStore,
    stalkerPlaylistKey,
} from './with-stalker-content.state';

/** The content feature's public methods. */
export function stalkerContentMethods({
    store,
    itvCache,
    dataService,
    parentalLock,
}: {
    store: StalkerContentStore;
    itvCache: StalkerItvCacheService;
    dataService: DataService;
    parentalLock: ParentalLockService;
}) {
    return {
        /** Explicit collection playback may resolve a hidden channel, subject to its parental lock. */
        findItvChannelForHandoff(id: string): StalkerItvChannel | null {
            const playlist = store.currentPlaylist();
            if (!playlist) return null;
            const locks = resolveStalkerWithheldCategoryIds(
                parentalLock,
                playlist._id,
                'itv'
            );
            return findStalkerHandoffChannel(
                itvCache.getChannels(playlist) ?? [],
                id,
                locks
            );
        },
        /**
         * Kicks off the full ITV channel list load as soon as the Live TV
         * section is entered (instead of waiting for the first category
         * click), so the all-channels view and category count badges are
         * available immediately. Safe to call repeatedly — the cache
         * de-duplicates in-flight loads and memoizes unsupported portals.
         */
        preloadItvChannels(): Promise<void> {
            return itvCache.ensureLoaded(store.currentPlaylist());
        },
        /**
         * Re-runs the content loader with unchanged params — the retry
         * for a failed append page.
         *
         * The guard reset comes FIRST: two failed appends are exactly what
         * opens the breaker, so without it this button would fast-fail
         * without a request and appear to do nothing for 30 seconds.
         */
        async retryContentPage(): Promise<void> {
            // Clear the flag synchronously, before the await: otherwise
            // this stays re-enterable and the next `nearEnd` event
            // fires a second retry.
            if (store.isContentRetrying()) return;
            const identity = () =>
                JSON.stringify([
                    store.currentPlaylist()?._id,
                    store.currentPlaylist()?.portalUrl,
                    store.selectedContentType(),
                    store.selectedCategoryId(),
                    store.searchPhrase(),
                    store.contentSortMode(),
                    store.genreChoice(),
                    store.page(),
                ]);
            const owner = identity();
            patchState(store, {
                appendError: null,
                isContentRetrying: true,
            });
            try {
                await resetHostConnectivityGuard(
                    dataService,
                    store.currentPlaylist()?.portalUrl
                );
                if (identity() === owner) store.getContentResource.reload();
            } finally {
                patchState(store, { isContentRetrying: false });
            }
        },
        async refreshItvChannels(): Promise<void> {
            await itvCache.refresh(store.currentPlaylist());
        },
        setCategories(
            type: StalkerContentType,
            categories: StalkerCategoryItem[]
        ) {
            patchState(store, {
                categoryPlaylistKey: stalkerPlaylistKey(
                    store.currentPlaylist()
                ),
                ...buildCategoryPatch(type, categories),
            });
        },
        // Clears only: called on portal switches and route teardown,
        // where a reload would ask the portal being left.
        resetCategories() {
            patchState(store, {
                vodCategories: [],
                seriesCategories: [],
                itvCategories: [],
                radioCategories: [],
                categoryError: null,
            });
        },
        /**
         * Refetches the current portal's categories. For a reset that
         * keeps the owner: the resource's params do not change then,
         * so it would not load on its own.
         */
        reloadCategories() {
            store.categoryResource.reload();
        },
        /**
         * Reads the list on screen again from its first page. For a list
         * whose source changed under unchanged params, such as a local copy
         * that a check just added titles to.
         */
        reloadContent() {
            // The genres are of the rows read before: keep them on screen, but
            // under no list, so the reload reads them again.
            const genres = store.genreTexts();
            patchState(store, {
                appendError: null,
                genreTexts: genres && { ...genres, listKey: '' },
            });
            store.setPage?.(0);
            store.getContentResource.reload();
        },
        /** Narrows the list on screen to one genre; `null` shows all of it. */
        setGenreFilter(genre: CatalogGenreKey | null) {
            store.setPage?.(0);
            patchState(store, {
                genreChoice: genre && {
                    scope: stalkerGenreScope(store),
                    genre,
                },
            });
        },
        setItvChannels(channels: StalkerItvChannel[]) {
            patchState(store, {
                itvChannels: channels,
                // The only caller clears the list for a category the
                // resource has not served yet, so nothing on screen
                // belongs to a category until it does.
                itvChannelsSource: null,
            });
        },
        setRadioChannels(channels: StalkerItvChannel[]) {
            patchState(store, { radioChannels: channels });
        },
    };
}
