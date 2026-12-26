import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import {
    FavoriteChannelFoldersService,
    FavoriteChannelsM3uExportService,
} from '@iptvnator/portal/shared/data-access';
import type {
    CollectionContentType,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import type { FavoriteFoldersView } from '../favorite-channel-folders/favorite-folders-view';
import type { FavoriteVodListsView } from '../favorite-vod-lists/favorite-vod-lists-view';
import {
    CollectionHeaderHost,
    createCollectionHeaderState,
} from './unified-collection-header';

const ITEM = { uid: 'synthetic::movie:1' } as UnifiedCollectionItem;
const build = jest.fn();

function setup() {
    const folders = signal<unknown[]>([]);
    const foldersFolded = signal(false);
    const selectionMode = signal(false);
    const selectableCount = signal(0);
    const lists = signal<unknown[]>([]);
    const listsFolded = signal(false);
    const filtered = signal(false);
    const favorites = signal<ReadonlySet<string>>(new Set());
    const folderView = {
        folders,
        panelFolded: foldersFolded,
        selectionMode,
        selectableCount,
        showPanel: jest.fn(),
        folderItems: () => [ITEM],
        currentFolder: () => undefined,
    } as unknown as FavoriteFoldersView;
    const listsView = {
        lists,
        panelFolded: listsFolded,
        showPanel: jest.fn(),
        filtered,
        currentList: () => ({ name: 'Weekend' }),
        headingKey: () => 'WORKSPACE.FAVORITE_LISTS.ALL',
        visibleItems: () => [ITEM, ITEM, ITEM],
    } as unknown as FavoriteVodListsView;
    const grid = signal<
        | { lists(): FavoriteVodListsView | null; filteredItems(): unknown[] }
        | undefined
    >({ lists: () => listsView, filteredItems: () => [ITEM] });
    const page = {
        mode: signal<'favorites' | 'recent'>('favorites'),
        hasLive: signal(true),
        enableFavoriteFolders: signal(true),
        alternateContent: signal<unknown>(null),
        nothingSaved: signal(false),
        selectedContentType: signal<CollectionContentType>('live'),
        folderView,
        gridTab: grid,
        currentTypeItems: signal<readonly unknown[]>([]),
        favoriteUidSet: favorites,
        onFavoriteToggled: jest.fn(async (item: UnifiedCollectionItem) =>
            favorites.set(new Set([item.uid]))
        ),
    } satisfies CollectionHeaderHost;
    return {
        page,
        grid,
        folders,
        foldersFolded,
        selectionMode,
        selectableCount,
        lists,
        listsFolded,
        filtered,
        folderView,
        listsView,
        favorites,
        header: TestBed.configureTestingModule({
            providers: [
                { provide: RuntimeCapabilitiesService, useValue: {} },
                {
                    provide: NotificationService,
                    useValue: { error: jest.fn() },
                },
                {
                    provide: FavoriteChannelsM3uExportService,
                    useValue: { build },
                },
                {
                    provide: FavoriteChannelFoldersService,
                    useValue: { folderOf: () => 'f1' },
                },
                { provide: TranslateService, useValue: {} },
            ],
        }).runInInjectionContext(() => createCollectionHeaderState(page)),
    };
}

describe('createCollectionHeaderState', () => {
    beforeEach(() => TestBed.resetTestingModule());

    it('exports channels with their folder name as the group', async () => {
        const s = setup();
        build.mockResolvedValue({ text: '#EXTM3U\n', exported: 0, skipped: 1 });
        await s.header.exportFavorites.run();
        const groupOf = build.mock.calls[0][1];
        expect(build.mock.calls[0][0]).toEqual([ITEM]);
        expect(groupOf(ITEM)).toBeUndefined();
        s.folders.set([{ id: 'f1', name: 'Synthetic sports' }]);
        expect(groupOf(ITEM)).toBe('Synthetic sports');
    });

    it('offers the M3U export on the Live TV tab of Favorites with rows', () => {
        const s = setup();
        expect(s.header.canExportFavorites()).toBe(false);
        s.page.currentTypeItems.set([ITEM]);
        expect(s.header.canExportFavorites()).toBe(true);
        s.page.selectedContentType.set('movie');
        expect(s.header.canExportFavorites()).toBe(false);
        s.page.selectedContentType.set('live');
        s.page.mode.set('recent');
        expect(s.header.canExportFavorites()).toBe(false);
    });

    it('offers the first folder in the header until a folder exists', () => {
        const s = setup();
        expect(s.header.firstFolder()).toBe(s.folderView);
        s.page.nothingSaved.set(true);
        expect(s.header.firstFolder()).toBeNull();
        s.page.nothingSaved.set(false);
        s.page.selectedContentType.set('movie');
        expect(s.header.firstFolder()).toBeNull();
        s.page.selectedContentType.set('live');
        s.folders.set([{}]);
        expect(s.header.firstFolder()).toBeNull();
    });

    it('offers channel selection with or without folders, until it starts', () => {
        const s = setup();
        expect(s.header.channelSelection()).toBeNull();
        s.selectableCount.set(2);
        expect(s.header.channelSelection()).toBe(s.folderView);
        s.folders.set([{}]);
        expect(s.header.channelSelection()).toBe(s.folderView);
        s.selectionMode.set(true);
        expect(s.header.channelSelection()).toBeNull();
        s.selectionMode.set(false);
        s.page.selectedContentType.set('movie');
        expect(s.header.channelSelection()).toBeNull();
    });

    it('offers the folded folders rail on Live TV, in the header', () => {
        const s = setup();
        expect(s.header.foldedRail()).toBeNull();
        s.folders.set([{}]);
        s.foldersFolded.set(true);
        const rail = s.header.foldedRail();
        expect(rail?.testId).toBe('favorite-show-folders');
        rail?.show();
        expect(s.folderView.showPanel).toHaveBeenCalled();
        expect(s.header.showFavSortButton()).toBe(true);
    });

    it('offers the folded lists rail on Movies, in the same place', () => {
        const s = setup();
        s.page.selectedContentType.set('movie');
        expect(s.header.foldedRail()).toBeNull();
        s.lists.set([{}]);
        s.listsFolded.set(true);
        const rail = s.header.foldedRail();
        expect(rail?.testId).toBe('favorite-show-lists');
        rail?.show();
        expect(s.listsView.showPanel).toHaveBeenCalled();
        expect(s.header.showMoreMenu()).toBe(true);
        expect(s.header.showFavSortButton()).toBe(false);
    });

    it('names the open list and counts what the grid shows after search', () => {
        const s = setup();
        s.page.selectedContentType.set('movie');
        expect(s.header.currentListLabel()).toBeNull();
        s.filtered.set(true);
        expect(s.header.currentListLabel()).toEqual({
            name: 'Weekend',
            key: 'WORKSPACE.FAVORITE_LISTS.ALL',
            count: 1,
        });
        s.grid.set(undefined);
        expect(s.header.currentListLabel()).toBeNull();
    });

    it('has no rail or lists on Watched or outside Favorites', () => {
        const s = setup();
        s.page.selectedContentType.set('movie');
        s.lists.set([{}]);
        s.listsFolded.set(true);
        s.page.alternateContent.set({});
        expect(s.header.foldedRail()).toBeNull();
        expect(s.header.vodLists()).toBeNull();
        expect(s.header.showMoreMenu()).toBe(false);
        s.page.currentTypeItems.set([ITEM]);
        expect(s.header.showMoreMenu()).toBe(true);
        s.page.enableFavoriteFolders.set(false);
        expect(s.header.enableGridLists()).toBe(false);
        s.page.mode.set('recent');
        expect(s.header.enableGridLists()).toBe(true);
    });

    it('favorites a title only when it is not one yet', async () => {
        const s = setup();
        await expect(s.header.ensureFavorite(ITEM)).resolves.toBe(true);
        await expect(s.header.ensureFavorite(ITEM)).resolves.toBe(true);
        expect(s.page.onFavoriteToggled).toHaveBeenCalledTimes(1);
    });
});
