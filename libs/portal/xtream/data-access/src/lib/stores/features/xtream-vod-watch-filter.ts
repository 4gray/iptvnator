import { computed, type Signal } from '@angular/core';
import {
    PortalWatchStateFilter,
    resolvePortalWatchState,
} from '@iptvnator/portal/shared/util/tokens';
import type { ContentType } from '../../xtream-state';
import type { PlaybackPositionsState } from './with-playback-positions.feature';
import type { XtreamSelectionItem } from './with-selection.models';
import type { CatalogVersions } from './with-catalog-versions.feature';

type VodIdentity = {
    xtream_id?: number | string;
    stream_id?: number | string;
};

/**
 * Provider movie identity is distinct from SQLite row IDs and episode IDs.
 * A card that stands for several versions has the state of the version that
 * was watched furthest.
 */
export function filterXtreamVodByWatchState<T extends VodIdentity>(
    items: T[],
    filter: PortalWatchStateFilter,
    positions: PlaybackPositionsState['playbackPositions'],
    versions?: ReadonlyMap<number, readonly VodIdentity[]>
): T[] {
    if (filter === null) return items;
    const stateOf = (item: VodIdentity) => {
        const id = Number(item.xtream_id ?? item.stream_id);
        return Number.isInteger(id) && id > 0
            ? resolvePortalWatchState(positions.get(`vod_${id}`))
            : null;
    };
    return items.filter((item) => {
        const copies = versions?.get(Number(item.xtream_id ?? item.stream_id));
        if (!copies) return stateOf(item) === filter;
        const states = copies.map(stateOf);
        const furthest = (
            ['watched', 'in-progress', 'unwatched'] as const
        ).find((state) => states.includes(state));
        return furthest === filter;
    });
}

/** The catalog list narrowed by the Movies-only watch status filter. */
export function createWatchFilteredContent(
    store: {
        selectedContentType: Signal<ContentType>;
        watchStateFilter: Signal<PortalWatchStateFilter>;
        currentPlaylist: Signal<{ id: string } | null>;
        positionsPlaylistId: Signal<string | null>;
        positionsLoadState: Signal<
            PlaybackPositionsState['positionsLoadState']
        >;
        playbackPositions: Signal<PlaybackPositionsState['playbackPositions']>;
    },
    cards: Signal<XtreamSelectionItem[]>,
    versions: Signal<CatalogVersions>
): Signal<XtreamSelectionItem[]> {
    return computed(() => {
        const content = cards();
        const filter = store.watchStateFilter();
        if (store.selectedContentType() !== 'vod' || filter === null)
            return content;
        if (
            store.positionsPlaylistId() !== store.currentPlaylist()?.id ||
            store.positionsLoadState() !== 'ready'
        )
            return [];
        return filterXtreamVodByWatchState(
            content,
            filter,
            store.playbackPositions(),
            versions()
        );
    });
}
