import { computed, inject, Injector, type Signal } from '@angular/core';
import {
    StalkerCatalogSyncService,
    type StalkerVodSource,
} from '@iptvnator/portal/stalker/data-access';
import type { PortalCatalogItemAddress } from '@iptvnator/portal/shared/util';
import { SettingsStore } from '@iptvnator/services';
import type { StalkerCatalogType } from '@iptvnator/shared/interfaces';

interface StalkerItemAddressSource {
    readonly selectedContentType: Signal<string | null | undefined>;
    readonly currentPlaylist: Signal<{ _id?: string } | null | undefined>;
}

/**
 * A portal cannot be asked for one title by id, the local copy can. So a
 * movie or series detail has an address exactly where the "Stalker local
 * catalog" lab is on and the desktop app can read the copy. Everywhere else
 * the detail stays a selection in memory, as before.
 */
export function createStalkerCatalogItemAddress(
    store: StalkerItemAddressSource
): PortalCatalogItemAddress<StalkerVodSource, { id?: unknown }> {
    const settings = inject(SettingsStore);
    // Asked for on first use: the service brings the portal request stack.
    const injector = inject(Injector);
    const type = (): StalkerCatalogType | null => {
        const section = store.selectedContentType();
        return section === 'vod' || section === 'series' ? section : null;
    };
    const enabled = computed(
        () =>
            settings.stalkerCatalogLab?.() === true &&
            type() !== null &&
            typeof window.electron?.dbGetStalkerCatalogItem === 'function'
    );

    return {
        enabled,
        // A source that was never copied has nothing to reopen a title
        // from, so its details are not named. Reading does not wait for
        // this: the stored state may still be loading after a reload.
        idOf: (item) => {
            const playlistId = store.currentPlaylist()?._id;
            const section = type();
            const copied =
                !!playlistId &&
                injector
                    .get(StalkerCatalogSyncService)
                    .snapshot(playlistId)
                    ?.types.some((state) => state.type === section) === true;
            return copied ? String(item?.id ?? '').trim() : '';
        },
        async resolve(id) {
            const playlistId = store.currentPlaylist()?._id;
            const section = type();
            if (!playlistId || !section || !enabled()) return null;
            const row = await window.electron.dbGetStalkerCatalogItem(
                playlistId,
                section,
                id
            );
            return row && typeof row === 'object'
                ? (row as StalkerVodSource)
                : null;
        },
    };
}
