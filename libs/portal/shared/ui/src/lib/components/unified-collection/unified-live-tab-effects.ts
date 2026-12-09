import { effect, Signal } from '@angular/core';
import { ResolvedLiveCollectionDetail } from '@iptvnator/portal/shared/data-access';
import {
    matchesOpenLiveCollectionItem,
    OpenLiveCollectionItemState,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { isCatalogUnavailable } from '@iptvnator/shared/interfaces';
import { UnifiedLiveEpgMap } from './unified-live-epg-map';
import { UnifiedLiveSelection } from './unified-live-selection';

/**
 * Registers the live-tab effects syncing the EPG preview map, catalog
 * unavailability cleanup, and auto-open requests. Must run in an injection context.
 */
export function setupUnifiedLiveTabEffects(options: {
    items: Signal<UnifiedCollectionItem[]>;
    autoOpenItem: Signal<OpenLiveCollectionItemState | null>;
    activeUid: Signal<string | null>;
    activeItem: Signal<UnifiedCollectionItem | null>;
    activeDetail: Signal<ResolvedLiveCollectionDetail | null>;
    epgVisibilityAny: boolean;
    epgPrograms: UnifiedLiveEpgMap;
    selection: UnifiedLiveSelection;
    onClose: () => void;
    onAutoOpenHandled: () => void;
}): void {
    effect(() => {
        const items = options.items();
        if (options.epgVisibilityAny) {
            options.epgPrograms.load(items);
        } else {
            options.epgPrograms.clear();
        }

        const activeUid = options.activeUid();
        const selected = items.find((item) => item.uid === activeUid);
        // During a switch the highlight belongs to the pending selection,
        // while the mounted detail still belongs to the previous item.
        const retainedUid = options.activeItem()?.uid;
        const retained = items.find((item) => item.uid === retainedUid);
        if (
            (activeUid && (!selected || isCatalogUnavailable(selected))) ||
            (retainedUid && (!retained || isCatalogUnavailable(retained)))
        ) {
            options.onClose();
        }
    });

    effect(() => {
        const target = options.autoOpenItem();
        const items = options.items();
        if (!target || items.length === 0) {
            return;
        }

        const matchedItem = items.find((item) =>
            matchesOpenLiveCollectionItem(item, target)
        );
        if (!matchedItem) {
            return;
        }

        // Handled only once the row is on screen: while it is merely the
        // pending highlight, `activeDetail` still belongs to the retained
        // stream, and `activate` folds this intent into the request in
        // flight instead of restarting it.
        if (
            options.activeUid() === matchedItem.uid &&
            options.activeItem()?.uid === matchedItem.uid &&
            options.activeDetail()
        ) {
            options.onAutoOpenHandled();
            return;
        }

        void options.selection.activate(matchedItem, true);
    });
}

