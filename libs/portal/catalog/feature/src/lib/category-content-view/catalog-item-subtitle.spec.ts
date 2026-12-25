import { signal } from '@angular/core';
import type { PortalCatalogFacade } from '@iptvnator/portal/shared/util';
import { createCatalogItemSubtitle } from './catalog-item-subtitle';

type SubtitleArgs = Parameters<typeof createCatalogItemSubtitle>;

describe('catalog item subtitle', () => {
    const isPaginatedContentLoading = signal(false);
    const isItemCountPending = signal(false);
    const categoryItemCount = signal(0);
    const catalog = {
        isPaginatedContentLoading,
        isItemCountPending,
        categoryItemCount,
        paginatedContent: signal([]),
    } as unknown as PortalCatalogFacade;
    const watchFilter = {
        blocked: signal(false),
        error: signal(false),
    } as unknown as SubtitleArgs[1];
    const hideWatched = { active: signal(false) } as unknown as SubtitleArgs[2];
    const subtitle = createCatalogItemSubtitle(
        catalog,
        watchFilter,
        hideWatched
    );

    beforeEach(() => {
        isPaginatedContentLoading.set(false);
        isItemCountPending.set(false);
        categoryItemCount.set(0);
    });

    it('counts the items of a list that is here', () => {
        categoryItemCount.set(1);
        expect(subtitle()).toEqual({
            key: 'WORKSPACE.CONTEXT.ITEM_COUNT_ONE',
            params: { count: 1 },
        });

        categoryItemCount.set(60000);
        expect(subtitle()).toEqual({
            key: 'WORKSPACE.CONTEXT.ITEM_COUNT_OTHER',
            params: { count: 60000 },
        });
    });

    it('says the saved catalog is loading while the shown items are only a first page', () => {
        categoryItemCount.set(50);
        isItemCountPending.set(true);

        expect(subtitle()).toEqual({
            key: 'WORKSPACE.SHELL.XTREAM_IMPORT_LOADING_CACHED',
            params: {},
        });
    });

    it('shows the loading text while the list loads, with or without the optional signal', () => {
        isPaginatedContentLoading.set(true);
        expect(subtitle().key).toBe('WORKSPACE.SHELL.XTREAM_IMPORT_LOADING');

        const plain = createCatalogItemSubtitle(
            {
                isPaginatedContentLoading: signal(false),
                categoryItemCount: signal(3),
                paginatedContent: signal([]),
            } as unknown as PortalCatalogFacade,
            watchFilter,
            hideWatched
        );
        expect(plain()).toEqual({
            key: 'WORKSPACE.CONTEXT.ITEM_COUNT_OTHER',
            params: { count: 3 },
        });
    });
});
