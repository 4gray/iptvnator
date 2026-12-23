import {
    afterNextRender,
    computed,
    effect,
    inject,
    Injector,
    signal,
    untracked,
} from '@angular/core';
import {
    clearNavigationStateKeys,
    consumeStalkerReturnMarker,
    getOpenStalkerItemState,
    getStalkerReturnByHistoryState,
    getStalkerSimilarOrigin,
    isProviderOnlyDetailState,
    normalizeStalkerHandoffIdentity,
    OPEN_STALKER_ITEM_STATE_KEY,
    PROVIDER_ONLY_DETAIL_PRESENTATION_STATE_KEY,
    STALKER_SIMILAR_ORIGIN,
    type PortalCatalogFacade,
} from '@iptvnator/portal/shared/util';
import { ParentalLockService } from '@iptvnator/services';
import { createCatalogItemAddress } from './catalog-item-address';
import { MiniPlayerService } from '@iptvnator/ui/playback/mini-player';

function itemIdentity(
    item: Record<string, unknown> | null | undefined
): string {
    return normalizeStalkerHandoffIdentity(
        item?.['id'] ??
            item?.['series_id'] ??
            item?.['movie_id'] ??
            item?.['stream_id']
    );
}

export function createStalkerCatalogHandoff<T extends Record<string, unknown>>(
    catalog: PortalCatalogFacade<unknown, T, T>,
    host: HTMLElement
) {
    const injector = inject(Injector);
    const providerOnlyItemId = signal<string | null>(null);
    const detailInputs = computed<Record<string, unknown> | undefined>(() =>
        catalog.provider === 'stalker'
            ? {
                  providerOnly:
                      providerOnlyItemId() !== null &&
                      providerOnlyItemId() ===
                          itemIdentity(catalog.selectedItem()),
              }
            : undefined
    );

    const isLocked = (item: Record<string, unknown>): boolean => {
        const playlistId = catalog.playlist()?.id;
        const section = catalog.contentType();
        const category = item['category_id'];
        return (
            !!playlistId &&
            (section === 'vod' || section === 'series') &&
            injector
                .get(ParentalLockService)
                .isStalkerCategoryLocked(
                    playlistId,
                    section,
                    typeof category === 'number' || typeof category === 'string'
                        ? category
                        : null
                )
        );
    };
    const address = createCatalogItemAddress(catalog, isLocked);

    function open(relatedEntry: boolean, restoreOrigin: boolean): void {
        if (catalog.provider !== 'stalker') return;
        const state = window.history.state;
        const section = catalog.contentType();
        const playlistId = catalog.playlist()?.id;
        const origin = restoreOrigin ? getStalkerSimilarOrigin(state) : null;
        const restored =
            origin &&
            !origin.search &&
            origin.catalog === section &&
            origin.playlistId === playlistId
                ? origin.item
                : null;
        const item = restored ?? getOpenStalkerItemState(state);
        if (!item) {
            // Browser Back can leave the marker on a consumed handoff. After
            // Forward, opening a title from the list must use the list's Back.
            if (
                !catalog.selectedItem() &&
                getStalkerReturnByHistoryState(state)
            ) {
                consumeStalkerReturnMarker();
            }
            address.open();
            return;
        }

        clearNavigationStateKeys([
            OPEN_STALKER_ITEM_STATE_KEY,
            'openFavoriteItem',
            'openRecentItem',
            PROVIDER_ONLY_DETAIL_PRESENTATION_STATE_KEY,
            ...(restored ? [STALKER_SIMILAR_ORIGIN] : []),
        ]);
        if ((restored || relatedEntry) && isLocked(item)) {
            consumeStalkerReturnMarker();
            return;
        }
        if (restored && origin?.catalogReturnId !== undefined) {
            catalog.restoreCatalogSimilarReturn?.(origin.catalogReturnId);
        }
        catalog.selectItem(item as T);
        catalog.refreshSnapshotSelection?.();
        providerOnlyItemId.set(
            isProviderOnlyDetailState(state) ? itemIdentity(item) || null : null
        );

        if (relatedEntry && !restored) {
            afterNextRender(
                () => {
                    const shell = host.querySelector<HTMLElement>(
                        'app-portal-detail-shell'
                    );
                    if (
                        !shell ||
                        itemIdentity(catalog.selectedItem()) !==
                            itemIdentity(item)
                    )
                        return;
                    shell.scrollTop = 0;
                    shell.focus({ preventScroll: true });
                },
                { injector }
            );
        }
    }

    // "Back to the player" from the mini player while its title was closed
    // in place on this very page: no navigation arrives, so open it here.
    const miniPlayer = inject(MiniPlayerService);
    effect(() => {
        if (!miniPlayer.reopenInPlace() || catalog.provider !== 'stalker')
            return;
        untracked(() => {
            const item = getOpenStalkerItemState(
                miniPlayer.takeReopenInPlace()
            );
            if (item) catalog.selectItem(item as T);
        });
    });

    return {
        detailInputs,
        open,
        reset: () => {
            providerOnlyItemId.set(null);
            address.cancel();
        },
    };
}
