import {
    computed,
    DestroyRef,
    effect,
    inject,
    Injector,
    Signal,
    signal,
} from '@angular/core';
import { FavoriteVodListsService } from '@iptvnator/portal/shared/data-access';
import {
    CollectionContentType,
    LiveLayoutSidebarStateService,
    UnifiedCollectionItem,
    WorkspaceFavoriteFoldersPanel,
} from '@iptvnator/portal/shared/util';
import { injectFavoriteFoldersFocus } from '../favorite-channel-folders/favorite-folders-focus';
import { createFavoriteFoldersLoad } from '../favorite-channel-folders/favorite-folders-load';
import { FavoriteVodListDialogs } from './favorite-vod-list-dialogs.service';

const ALL = 'all';
const UNLISTED = 'unfiled';
const LABELS = 'WORKSPACE.FAVORITE_LISTS';
const DRAWER_LABELS = {
    aria: LABELS + '.OPEN_LISTS',
    tooltip: LABELS + '.LISTS',
};

export type FavoriteVodListsView = ReturnType<
    typeof createFavoriteVodListsView
>;

/**
 * Lists of favorite movies and series on the Favorites page. The shell's
 * folders panel shows them as a rail: All, Not in a list, then the lists.
 * A title can be in several lists, so the rail filters and never moves.
 * The view lives as long as its grid, so it is active while it exists.
 */
export function createFavoriteVodListsView(options: {
    enabled: Signal<boolean>;
    /** False keeps the lists out of the shell's rail (menus only). */
    rail: Signal<boolean>;
    contentType: Signal<CollectionContentType>;
    items: Signal<UnifiedCollectionItem[]>;
}) {
    const injector = inject(Injector);
    const panel = inject(WorkspaceFavoriteFoldersPanel, { optional: true });
    const sidebar = inject(LiveLayoutSidebarStateService);
    const panelFolded = sidebar.isCollapsedFor('favorite-folders');
    const focusAfterRender = injectFavoriteFoldersFocus();
    const store = () => injector.get(FavoriteVodListsService);
    const dialogs = () => injector.get(FavoriteVodListDialogs);
    const loading = createFavoriteFoldersLoad(
        options.enabled,
        store,
        LABELS + '.SAVE_FAILED'
    );
    inject(DestroyRef).onDestroy(() => {
        if (options.enabled() && options.rail()) panel?.clear('lists');
    });

    const lists = computed(() => (options.enabled() ? store().lists() : []));
    const listId = signal(ALL);
    const currentId = computed(() => {
        const id = listId();
        const entries = lists();
        return entries.length &&
            (id === UNLISTED || entries.some((list) => list.id === id))
            ? id
            : ALL;
    });
    const currentList = computed(() =>
        lists().find((list) => list.id === currentId())
    );
    const membership = computed(() => {
        return new Map(
            options.items().map((item) => [item.uid, store().listsOf(item)])
        );
    });
    const visibleItems = computed(() => {
        const id = currentId();
        const items = options.items();
        if (id === ALL) return items;
        const of = membership();
        return items.filter((item) => {
            const ids = of.get(item.uid) ?? [];
            return id === UNLISTED ? ids.length === 0 : ids.includes(id);
        });
    });
    const entries = computed(() => {
        const of = membership();
        const items = options.items();
        const count = (id: string) =>
            items.filter((item) => of.get(item.uid)?.includes(id)).length;
        return [
            {
                id: ALL,
                labelKey:
                    options.contentType() === 'series'
                        ? LABELS + '.ALL_SERIES'
                        : LABELS + '.ALL_MOVIES',
                count: items.length,
            },
            {
                id: UNLISTED,
                labelKey: LABELS + '.WITHOUT_LIST',
                count: items.filter((item) => !of.get(item.uid)?.length).length,
            },
            ...lists().map((list) => ({ ...list, count: count(list.id) })),
        ];
    });

    function selectList(id: string): void {
        listId.set(id);
    }

    function setPanelFolded(folded: boolean): void {
        sidebar.setState('favorite-folders', folded ? 'collapsed' : 'expanded');
        focusAfterRender(
            folded
                ? '[data-favorite-folder-show]'
                : '[data-favorite-folder-hide]'
        );
    }

    async function create(
        items: readonly UnifiedCollectionItem[] = [],
        beforeSave?: () => Promise<boolean>
    ): Promise<void> {
        const firstList = !lists().length;
        const id = await dialogs().create(items, beforeSave);
        if (!id) return;
        if (firstList && panelFolded()) sidebar.expand('favorite-folders');
        if (!items.length) selectList(id);
    }

    async function rename(id?: string): Promise<void> {
        const list = lists().find((entry) => entry.id === (id ?? currentId()));
        if (list) await dialogs().rename(list);
    }

    async function remove(id?: string): Promise<void> {
        const list = lists().find((entry) => entry.id === (id ?? currentId()));
        if (!list) return;
        const removed = await dialogs().remove(list, store().countIn(list.id));
        if (removed && listId() === list.id) selectList(ALL);
    }

    async function toggle(
        item: UnifiedCollectionItem,
        id: string
    ): Promise<void> {
        const member = !(membership().get(item.uid) ?? []).includes(id);
        const stillCurrent = loading.captureProfile();
        try {
            await store().setMember([item], id, member);
        } catch {
            if (stillCurrent()) loading.reportFailure();
        }
    }

    effect(() => {
        if (!options.enabled() || !options.rail()) return;
        if (!lists().length) {
            panel?.clear('lists');
            return;
        }
        panel?.set({
            kind: 'lists',
            drawerLabels: DRAWER_LABELS,
            entries: entries(),
            selectedId: currentId(),
            onSelect: selectList,
            onCreate: () => void create(),
            onCollapse: () => setPanelFolded(true),
            onRename: (id) => void rename(id),
            onRemove: (id) => void remove(id),
        });
    });

    return {
        lists,
        currentList,
        visibleItems,
        isLoading: loading.isLoading,
        headingKey: computed(() =>
            currentId() === UNLISTED
                ? LABELS + '.WITHOUT_LIST'
                : options.contentType() === 'series'
                  ? LABELS + '.ALL_SERIES'
                  : LABELS + '.ALL_MOVIES'
        ),
        filtered: computed(() => currentId() !== ALL),
        canList: (item: UnifiedCollectionItem) => store().canList(item),
        inAnyList: (item: UnifiedCollectionItem) =>
            (membership().get(item.uid) ?? []).length > 0,
        isMember: (item: UnifiedCollectionItem, id: string) =>
            (membership().get(item.uid) ?? []).includes(id),
        listNames: (item: UnifiedCollectionItem) => {
            const ids = membership().get(item.uid) ?? [];
            return lists()
                .filter((list) => ids.includes(list.id))
                .filter((list) => list.id !== currentId())
                .map((list) => list.name);
        },
        panelFolded,
        showPanel: () => setPanelFolded(false),
        create,
        rename,
        remove,
        toggle,
        load: loading.load,
        resetForProfile: () => {
            loading.reset();
            selectList(ALL);
        },
    };
}
