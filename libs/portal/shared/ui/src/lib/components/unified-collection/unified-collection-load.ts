import {
    computed,
    effect,
    resource,
    inject,
    Signal,
    signal,
    untracked,
    ChangeDetectorRef,
    DestroyRef,
} from '@angular/core';
import { Store } from '@ngrx/store';
import {
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import {
    CollectionLoadRequest,
    CollectionMode,
    UnifiedCollectionDataService,
    UnifiedFavoritesDataService,
} from '@iptvnator/portal/shared/data-access';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import type { CollectionScopeState } from './unified-collection-scope';

/**
 * Re-load the collection whenever what it should contain changes: its mode,
 * the playlist or scope it is bound to, and — for favorites — the playlist
 * rows themselves, since a heart toggled anywhere else in the app lands
 * there rather than in this page's state.
 *
 * Must run in an injection context (the hosting component's field
 * initializer or constructor).
 */
export function setupCollectionLoad(options: {
    mode: Signal<CollectionMode>;
    request: Signal<CollectionLoadRequest>;
    load: (
        request: CollectionLoadRequest & { mode: CollectionMode },
        options?: { background?: boolean }
    ) => Promise<UnifiedCollectionItem[] | null>;
    loadFolders: () => Promise<unknown>;
    onLoaded: (items: UnifiedCollectionItem[]) => void;
}): (options?: { background?: boolean }) => Promise<void> {
    const store = inject(Store);
    const data = inject(UnifiedCollectionDataService);
    const playlists = store.selectSignal(selectAllPlaylistsMeta);
    const playlistsLoaded = store.selectSignal(selectPlaylistsLoadingFlag);

    const favoritesReloadKey = computed(() => {
        if (options.mode() !== 'favorites') {
            return 'recent';
        }

        if (!playlistsLoaded()) {
            return null;
        }

        return playlists()
            .map((playlist) =>
                [
                    playlist._id,
                    playlist.serverUrl
                        ? 'xtream'
                        : playlist.macAddress
                          ? 'stalker'
                          : 'm3u',
                    JSON.stringify(playlist.favorites ?? []),
                ].join('::')
            )
            .join('|');
    });

    /**
     * `background` marks a reload the user did not ask for (sync or another
     * window changed the stored data): it refreshes the rows in place
     * without the reload indicator.
     */
    const reload = async (reloadOptions?: { background?: boolean }) => {
        const stillCurrent = data.captureProfile();
        const [items] = await Promise.all([
            options.load(
                { mode: options.mode(), ...options.request() },
                reloadOptions
            ),
            options.loadFolders(),
        ]);
        if (items && stillCurrent() && data.allItems() === items)
            options.onLoaded(items);
    };

    let previousView: string | undefined;
    effect(() => {
        const view = JSON.stringify([options.mode(), options.request()]);
        favoritesReloadKey();
        // Only the playlist rows moved (a heart toggled elsewhere, a sync
        // pull): the user is still looking at the same view.
        const background = view === previousView;
        previousView = view;
        untracked(() => void reload({ background }));
    });
    return reload;
}

const EMPTY_ITEMS: UnifiedCollectionItem[] = [];

export function createCollectionRequests(options: {
    scopeState: CollectionScopeState;
    playlistId: Signal<string | undefined>;
    portalType: Signal<string | undefined>;
    mode: Signal<CollectionMode>;
    search: Signal<string>;
}) {
    const data = inject(UnifiedCollectionDataService);
    const requested = computed<CollectionLoadRequest>(() => ({
        scope: options.scopeState.effective(),
        playlistId: options.playlistId(),
        portalType: options.portalType(),
    }));
    // Clear and drag reorder still target the visible rows while a new scope loads.
    const mutation = computed(() => data.loadedRequest() ?? requested());
    const scopedItems = computed(() => {
        const loaded = data.loadedRequest();
        const { scope, playlistId, portalType } = requested();
        return loaded?.scope === scope &&
            (scope === 'all' ||
                (loaded.playlistId === playlistId &&
                    loaded.portalType === portalType))
            ? data.allItems()
            : EMPTY_ITEMS;
    });
    const emptyPlaylist = computed(
        () =>
            options.scopeState.effective() === 'playlist' &&
            !options.search() &&
            !data.allItems().length
    );
    const inventoryReady = inject(Store).selectSignal(
        selectPlaylistsLoadingFlag
    );
    // Only probe rows loaded with a complete inventory. The flag itself
    // changes before the post-hydration reload replaces the first rows.
    const ready = signal(false);
    const hint = createOtherFavoritesHint(
        options.mode,
        requested,
        emptyPlaylist,
        ready
    );
    const otherFavorites = computed(() => hint.hasValue() && !!hint.value());
    let prefetched:
        | { request: CollectionLoadRequest; items: UnifiedCollectionItem[] }
        | undefined;
    const load: typeof data.load = (params, options) => {
        ready.set(inventoryReady());
        const saved = prefetched;
        prefetched = undefined;
        if (
            saved &&
            params.mode === 'favorites' &&
            params.scope === 'all' &&
            params.playlistId === saved.request.playlistId &&
            data.loadedRequest() === saved.request
        ) {
            return data.load(params, {
                ...options,
                prefetchedFavorites: saved.items,
            });
        }
        return data.load(params, options);
    };
    const { pendingDefault, select } = options.scopeState;
    const loading = computed(
        () => data.isLoading() || (pendingDefault() && hint.isLoading())
    );

    // Resolve once, before the empty screen appears. Later removals and
    // sync updates only refresh the shortcut on the selected source.
    effect(() => {
        if (!pendingDefault() || data.isLoading() || !ready()) return;
        const loaded = data.loadedRequest();
        if (
            !loaded ||
            loaded.playlistId !== options.playlistId() ||
            hint.isLoading()
        )
            return;
        pendingDefault.set(false);
        const items = hint.hasValue() ? hint.value() : null;
        if (items) {
            prefetched = { request: loaded, items };
            select('all');
        }
    });
    return {
        requested,
        load,
        mutation,
        scopedItems,
        emptyPlaylist,
        otherFavorites,
        loading,
    };
}

/** Check the actual All sources result without replacing the visible collection. */
function createOtherFavoritesHint(
    mode: Signal<CollectionMode>,
    request: Signal<CollectionLoadRequest>,
    emptyPlaylist: Signal<boolean>,
    ready: Signal<boolean>
) {
    const data = inject(UnifiedCollectionDataService);
    const favorites = inject(UnifiedFavoritesDataService);
    const sources = inject(Store).selectSignal(selectAllPlaylistsMeta);
    return resource({
        params: () => {
            const { playlistId } = request();
            const loaded = data.loadedRequest();
            if (
                mode() !== 'favorites' ||
                !ready() ||
                !emptyPlaylist() ||
                !playlistId ||
                loaded?.scope !== 'playlist' ||
                loaded.playlistId !== playlistId ||
                data.isLoading() ||
                !sources().some(
                    (source) => source._id && source._id !== playlistId
                )
            ) {
                return undefined;
            }
            // A new load or profile invalidates any pending result.
            return loaded;
        },
        loader: async ({ params }) => {
            const items = await favorites.getFavorites('all');
            return items.some((item) => item.playlistId !== params.playlistId)
                ? items
                : null;
        },
    });
}

export function setupCollectionProfileSwitch(options: {
    resetFolders: () => void;
    resetView: () => void;
    reload: () => Promise<void>;
}): void {
    const data = inject(UnifiedCollectionDataService);
    const changeDetector = inject(ChangeDetectorRef);
    const reset = () => {
        data.resetForProfile();
        options.resetFolders();
        options.resetView();
        // Destroy the previous profile's player before another list can mount it.
        changeDetector.detectChanges();
        void options.reload();
    };
    window.addEventListener('iptvnator-profile-switched', reset);
    inject(DestroyRef).onDestroy(() =>
        window.removeEventListener('iptvnator-profile-switched', reset)
    );
}
