import { OPEN_STALKER_ITEM_STATE_KEY } from '@iptvnator/portal/shared/util';
import {
    resumeFromMiniPlayer,
    returnStateForMiniPlayer,
} from '@iptvnator/ui/playback/mini-player';
import type { VodDetailsItem } from '@iptvnator/shared/interfaces';

interface StalkerVodMiniPlayerResume {
    /** The movie the page shows; null for a series or while loading. */
    readonly item: () => VodDetailsItem | null;
    /** The stored position of this movie is in hand. */
    readonly positionLoaded: () => boolean;
    readonly positionSeconds: () => number | null;
    readonly play: (item: VodDetailsItem, positionSeconds?: number) => void;
}

/**
 * Back from the mini player on a Stalker movie: the page starts the movie
 * again from its saved second, like its own Continue does. A series detail
 * is handled by its series view. Call in an injection context.
 */
export function resumeStalkerVodFromMiniPlayer(
    host: StalkerVodMiniPlayerResume
): void {
    resumeFromMiniPlayer(
        () => host.item() !== null && host.positionLoaded(),
        () => {
            const item = host.item();
            if (item) host.play(item, host.positionSeconds() ?? undefined);
        }
    );
}

/** The same for the detail of Favorites and Recently viewed. */
export function resumeStalkerCollectionVodFromMiniPlayer(host: {
    readonly vodDetailsItem: () => VodDetailsItem | null;
    readonly selectedVodPlaybackPosition: () => number | null;
    readonly playback: { readonly positionLoaded: () => boolean };
    onVodPlay(item: VodDetailsItem): void;
    onVodResume(event: { item: VodDetailsItem; positionSeconds: number }): void;
}): void {
    resumeStalkerVodFromMiniPlayer({
        item: host.vodDetailsItem,
        positionLoaded: host.playback.positionLoaded,
        positionSeconds: host.selectedVodPlaybackPosition,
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
