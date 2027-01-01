import { Location } from '@angular/common';
import { DestroyRef, effect, inject, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import type { PortalCatalogFacade } from '@iptvnator/portal/shared/util';

/** Query parameter that names the detail shown over a category list. */
const CATALOG_ITEM_QUERY_PARAM = 'item';

/**
 * Gives an inline detail an address: `?item=<id>` on the category route.
 *
 * Writing. The parameter follows the selection. It is put on the current
 * history entry with `Location.replaceState`, not with a router navigation:
 * the entry keeps its state (return markers, the Similar origin) and its
 * navigation id, and opening or closing a detail stays what it was, a change
 * inside one entry.
 *
 * Reading. Only an address the user arrived at is opened: a reload, a pasted
 * address, browser Back or Forward. A navigation the app makes itself can
 * carry the parameter along by accident (`queryParamsHandling`), and must
 * not reopen a title because of it.
 */
export function createCatalogItemAddress<T extends Record<string, unknown>>(
    catalog: PortalCatalogFacade<unknown, T, T>,
    isLocked: (item: T) => boolean
) {
    const source = catalog.itemAddress;
    if (!source) {
        return { open: () => undefined, cancel: () => undefined };
    }
    const address = source;
    const router = inject(Router);
    const location = inject(Location);
    let request = 0;
    // An answer must not outlive the view that asked: the facade does.
    inject(DestroyRef).onDestroy(() => {
        request++;
    });

    function write(id: string): void {
        const tree = router.parseUrl(location.path(true));
        const { [CATALOG_ITEM_QUERY_PARAM]: current, ...rest } =
            tree.queryParams;
        if ((current ?? '') === id) return;
        tree.queryParams = id
            ? { ...rest, [CATALOG_ITEM_QUERY_PARAM]: id }
            : rest;
        location.replaceState(
            router.serializeUrl(tree),
            '',
            window.history.state
        );
    }

    /** `null`: titles cannot be read back, the address is left alone. */
    const wanted = (): string | null =>
        address.enabled() ? address.idOf(catalog.selectedItem()) : null;
    const apply = (id: string | null): void => {
        if (id !== null) write(id);
    };
    const sync = (): void => apply(untracked(wanted));

    effect(() => {
        const id = wanted();
        untracked(() => apply(id));
    });
    // The router writes its own idea of the address on every navigation.
    router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
        if (event instanceof NavigationEnd) sync();
    });

    /** Opens the title the address names, when the user arrived at it. */
    function open(): void {
        const navigation = router.lastSuccessfulNavigation();
        const arrived =
            navigation?.trigger === 'popstate' ||
            navigation?.previousNavigation === null;
        const param =
            navigation?.finalUrl?.queryParams[CATALOG_ITEM_QUERY_PARAM];
        const id = typeof param === 'string' ? param.trim() : '';
        if (!arrived || !id || !address.enabled()) return;

        const token = ++request;
        const playlistId = catalog.playlist()?.id;
        const section = catalog.contentType();
        void address
            .resolve(id)
            .then((item) => {
                if (
                    !item ||
                    token !== request ||
                    catalog.selectedItem() ||
                    catalog.playlist()?.id !== playlistId ||
                    catalog.contentType() !== section ||
                    isLocked(item)
                ) {
                    return;
                }
                catalog.selectItem(item);
                catalog.refreshSnapshotSelection?.();
            })
            .catch(() => undefined);
    }

    return {
        open,
        /** Drops an answer that is still on its way. */
        cancel: () => {
            request++;
        },
    };
}
