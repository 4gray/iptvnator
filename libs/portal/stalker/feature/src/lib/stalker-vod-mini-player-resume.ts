import { OPEN_STALKER_ITEM_STATE_KEY } from '@iptvnator/portal/shared/util';
import {
    resumeFromMiniPlayer,
    returnStateForMiniPlayer,
} from '@iptvnator/ui/playback/mini-player';
import { normalizeStalkerEntityId } from '@iptvnator/portal/stalker/data-access';
import type { VodDetailsItem } from '@iptvnator/shared/interfaces';

interface StalkerVodMiniPlayerResume {
    /** The movie the page shows; null for a series or while loading. */
    readonly item: () => VodDetailsItem | null;
    readonly play: (item: VodDetailsItem, positionSeconds: number) => void;
}

/** An opaque movie id has no numeric position row to wait for. */
export function resumeStalkerVodFromMiniPlayer(
    host: StalkerVodMiniPlayerResume
): void {
    resumeFromMiniPlayer(
        ({ contentInfo, catalogIdentity }) => {
            const item = host.item();
            if (
                item?.type !== 'stalker' ||
                contentInfo?.contentType !== 'vod' ||
                item.playlistId !== contentInfo.playlistId
            )
                return false;
            const id = normalizeStalkerEntityId(item.data.id);
            if (!id) return false;
            return catalogIdentity
                ? catalogIdentity.type === 'vod' &&
                      catalogIdentity.playlistId === item.playlistId &&
                      normalizeStalkerEntityId(catalogIdentity.id) === id
                : Number(id) === contentInfo.contentXtreamId;
        },
        (_, positionSeconds) => {
            const item = host.item();
            if (item) host.play(item, positionSeconds);
        }
    );
}

/** The same for the detail of Favorites and Recently viewed. */
export function resumeStalkerCollectionVodFromMiniPlayer(host: {
    readonly vodDetailsItem: () => VodDetailsItem | null;
    onVodPlay(item: VodDetailsItem): void;
    onVodResume(event: { item: VodDetailsItem; positionSeconds: number }): void;
}): void {
    resumeStalkerVodFromMiniPlayer({
        item: host.vodDetailsItem,
        play: (item, positionSeconds) =>
            positionSeconds
                ? host.onVodResume({ item, positionSeconds })
                : host.onVodPlay(item),
    });
}

/**
 * A catalog detail has no URL of its own: the item lives in the store and is
 * dropped when the catalog page is left. This puts it into the state the
 * mini player returns with, so the catalog opens it again
 * (`createStalkerCatalogHandoff`). Call in an injection context.
 */
export function reopenStalkerItemFromMiniPlayer(
    item: () => object | null
): void {
    returnStateForMiniPlayer(() => {
        const selected = item();
        return selected ? { [OPEN_STALKER_ITEM_STATE_KEY]: selected } : null;
    });
}
