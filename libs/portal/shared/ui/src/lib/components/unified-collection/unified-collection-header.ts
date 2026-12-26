import { computed, inject, Injector, Signal } from '@angular/core';
import { FavoriteChannelFoldersService } from '@iptvnator/portal/shared/data-access';
import {
    CollectionContentType,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import type { FavoriteFoldersView } from '../favorite-channel-folders/favorite-folders-view';
import type { FavoriteVodListsView } from '../favorite-vod-lists/favorite-vod-lists-view';
import { createExportFavoritesAction } from './unified-collection-export-action';

export interface FoldedRail {
    readonly testId: string;
    readonly labelKey: string;
    show(): void;
}

/** The page fields the header reads; signals are read lazily. */
export interface CollectionHeaderHost {
    mode: Signal<'favorites' | 'recent'>;
    hasLive: Signal<boolean>;
    /** Folders and lists belong to global Favorites only. */
    enableFavoriteFolders: Signal<boolean>;
    /** Watched replaces the tabs; it has no rail. */
    alternateContent: Signal<unknown>;
    /** The whole page is the standby screen. */
    nothingSaved: Signal<boolean>;
    selectedContentType: Signal<CollectionContentType>;
    folderView: FavoriteFoldersView;
    gridTab: Signal<
        | {
              lists(): FavoriteVodListsView | null;
              filteredItems(): readonly unknown[];
          }
        | undefined
    >;
    currentTypeItems: Signal<readonly unknown[]>;
    favoriteUidSet: Signal<ReadonlySet<string>>;
    onFavoriteToggled(item: UnifiedCollectionItem): Promise<void>;
}

/**
 * Must run in an injection context (the page's field initializer).
 *
 * What the collection header says and offers on top of its title: the
 * button that brings a folded folders or lists rail back (the same corner on
 * every tab), the list on screen ("Favorites > Weekend 3"), and whether the
 * page's ⋮ menu has anything to offer.
 */
export function createCollectionHeaderState(page: CollectionHeaderHost) {
    const injector = inject(Injector);
    /** The folder a channel is filed in, by name; exports use it as group. */
    const folderNameOf = (item: UnifiedCollectionItem) => {
        const folders = page.folderView.folders();
        if (!folders.length) return undefined;
        const id = injector.get(FavoriteChannelFoldersService).folderOf(item);
        return folders.find((folder) => folder.id === id)?.name;
    };
    const onFavorites = computed(
        () => page.enableFavoriteFolders() && !page.alternateContent()
    );
    /** The lists of the movies or series grid on screen, on Favorites. */
    const vodLists = computed(() =>
        onFavorites() && page.selectedContentType() !== 'live'
            ? (page.gridTab()?.lists() ?? null)
            : null
    );
    /** The channel folders of Favorites, while Live TV is on screen. */
    const channelFolders = computed(() =>
        onFavorites() && page.selectedContentType() === 'live'
            ? page.folderView
            : null
    );
    const foldedRail = computed<FoldedRail | null>(() => {
        if (!onFavorites()) return null;
        if (page.selectedContentType() === 'live') {
            const folders = page.folderView;
            return folders.folders().length && folders.panelFolded()
                ? {
                      testId: 'favorite-show-folders',
                      labelKey: 'WORKSPACE.FAVORITE_FOLDERS.OPEN_FOLDERS',
                      show: () => folders.showPanel(),
                  }
                : null;
        }
        const lists = vodLists();
        return lists?.lists().length && lists.panelFolded()
            ? {
                  testId: 'favorite-show-lists',
                  labelKey: 'WORKSPACE.FAVORITE_LISTS.OPEN_LISTS',
                  show: () => lists.showPanel(),
              }
            : null;
    });
    const currentListLabel = computed(() => {
        const lists = vodLists();
        if (!lists?.filtered()) return null;
        return {
            name: lists.currentList()?.name ?? null,
            key: lists.headingKey(),
            // What the grid shows, after the header search.
            count: (page.gridTab()?.filteredItems() ?? lists.visibleItems())
                .length,
        };
    });

    return {
        /** Live favorites as an `.m3u` file: the folder on screen, or all. */
        exportFavorites: createExportFavoritesAction({
            items: () => page.folderView.folderItems(),
            groupOf: (item) => folderNameOf(item),
            fileName: () => page.folderView.currentFolder()?.name,
        }),
        canExportFavorites: computed(
            () =>
                page.mode() === 'favorites' &&
                page.selectedContentType() === 'live' &&
                page.currentTypeItems().length > 0
        ),
        vodLists,
        /** Until a folder exists; from then on the folder rail creates them. */
        firstFolder: computed(() => {
            const folders = channelFolders();
            return folders?.folders().length || page.nothingSaved()
                ? null
                : folders;
        }),
        /** Set while there are channels to select and selecting is off. */
        channelSelection: computed(() => {
            const folders = channelFolders();
            return folders?.selectableCount() && !folders.selectionMode()
                ? folders
                : null;
        }),
        foldedRail,
        currentListLabel,
        showMoreMenu: computed(
            () => !!vodLists() || page.currentTypeItems().length > 0
        ),
        /** Joining a list makes a title a favorite first (lists label them). */
        ensureFavorite: async (item: UnifiedCollectionItem) => {
            if (!page.favoriteUidSet().has(item.uid))
                await page.onFavoriteToggled(item);
            return page.favoriteUidSet().has(item.uid);
        },
        /** Lists ride along on Recently viewed's menus; the rail is Favorites'. */
        enableGridLists: computed(
            () => page.enableFavoriteFolders() || page.mode() === 'recent'
        ),
        showFavSortButton: computed(
            () =>
                page.mode() === 'favorites' &&
                page.selectedContentType() === 'live' &&
                page.hasLive()
        ),
    };
}
