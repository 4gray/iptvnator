import {
    captureHistoryOwner,
    captureHistorySource,
    XtreamHistoryOrder,
} from '@iptvnator/services/history-events';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import { DestroyRef, inject, Signal } from '@angular/core';
import {
    patchState,
    signalStoreFeature,
    type,
    withMethods,
    withState,
} from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { pipe, switchMap } from 'rxjs';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    ContentMetadataPatch,
    PortalRecentItem,
} from '@iptvnator/shared/interfaces';
import {
    XTREAM_DATA_SOURCE,
    type XtreamPlayedContent,
} from './data-sources/xtream-data-source.interface';

export interface RecentlyViewedItem extends PortalRecentItem {
    /** @deprecated Native row ID; absent for received history without a catalog row. */
    content_id: number | string | null;
}

const recentOperations = () => import('./xtream-recent-operations');
const captureRecentOwner = (playlistId: string) =>
    captureHistoryOwner(
        sourceConnection()?.instanceId,
        playlistId,
        () => sourceConnection()?.instanceId,
        'history'
    );

export const withRecentItems = function () {
    return signalStoreFeature(
        { state: type<{ playlistId: string | null }>() },
        withState<{ recentItems: RecentlyViewedItem[] }>({
            recentItems: [],
        }),
        withMethods(
            (
                store,
                dataSource = inject(XTREAM_DATA_SOURCE),
                runtime = inject(RuntimeCapabilitiesService),
                historyOrder = inject(XtreamHistoryOrder)
            ) => {
                const publish = (
                    id: string,
                    current: () => boolean,
                    items: RecentlyViewedItem[]
                ) => {
                    if (current() && store.playlistId() === id)
                        patchState(store, { recentItems: items });
                };
                let loadSequence = 0;
                let refresh: (() => void) | undefined;
                const changes = new AbortController();
                window.addEventListener(
                    'iptvnator-history-changed',
                    () => refresh?.(),
                    { signal: changes.signal }
                );
                window.addEventListener(
                    'iptvnator-profile-switched',
                    () => {
                        patchState(store, { recentItems: [] });
                        refresh?.();
                    },
                    { signal: changes.signal }
                );
                inject(DestroyRef).onDestroy(() => {
                    loadSequence++;
                    changes.abort();
                });
                const loadRecentItems = rxMethod<{ id: string }>(
                    pipe(
                        switchMap(async (playlist) => {
                            const requestId = ++loadSequence;
                            const sourceCurrent = captureHistorySource(
                                sourceConnection()?.instanceId,
                                playlist.id,
                                () => sourceConnection()?.instanceId
                            );
                            const current = captureRecentOwner(playlist.id);
                            refresh = () => {
                                if (
                                    sourceCurrent() &&
                                    store.playlistId() === playlist.id
                                )
                                    loadRecentItems(playlist);
                            };
                            let items: RecentlyViewedItem[];
                            try {
                                const { loadXtreamRecent } =
                                    await recentOperations();
                                items = await loadXtreamRecent(
                                    dataSource,
                                    playlist.id
                                );
                            } catch {
                                // A retired/offline read must not terminate this mounted rxMethod.
                                return;
                            }
                            if (requestId === loadSequence)
                                publish(playlist.id, current, items);
                        })
                    )
                );
                return {
                    loadRecentItems,
                    async prepareRecentActions(): Promise<void> {
                        await recentOperations();
                    },
                    addRecentItem: rxMethod<{
                        xtreamId: number | string;
                        contentType: 'live' | 'movie' | 'series';
                        playlist: Signal<{ id: string } | null | undefined>;
                        backdropUrl?: string;
                        playedContent?: XtreamPlayedContent;
                        viewedAt?: string;
                    }>(
                        pipe(
                            switchMap(async ({ playlist, ...item }) => {
                                const playlistId = playlist()?.id;
                                if (!playlistId) return;
                                const current = captureRecentOwner(playlistId);
                                const sqlite =
                                    runtime.supportsXtreamSqliteDataSource;
                                const write = async () => {
                                    const { recordXtreamRecent } =
                                        await recentOperations();
                                    return recordXtreamRecent(
                                        dataSource,
                                        sqlite,
                                        { ...item, playlistId },
                                        current
                                    );
                                };
                                let items: RecentlyViewedItem[] | undefined;
                                try {
                                    items = sqlite
                                        ? await historyOrder.run(
                                              playlistId,
                                              write,
                                              item.contentType === 'live'
                                                  ? playlistId
                                                  : undefined
                                          )
                                        : await write();
                                } catch {
                                    // One refused/offline confirmation must not end the long-lived rxMethod.
                                    return;
                                }
                                if (items) publish(playlistId, current, items);
                            })
                        )
                    ),
                    async backfillContentMetadata({
                        xtreamId,
                        contentType,
                        playlist,
                        patch,
                    }: {
                        xtreamId: number | string;
                        contentType: 'live' | 'movie' | 'series';
                        playlist: Signal<{ id: string } | null | undefined>;
                        patch: ContentMetadataPatch;
                    }): Promise<void> {
                        const playlistId = playlist()?.id;
                        if (!playlistId) return;
                        const current = captureRecentOwner(playlistId);
                        const { backfillXtreamRecentMetadata } =
                            await recentOperations();
                        if (!current()) return;
                        await backfillXtreamRecentMetadata(
                            dataSource,
                            runtime.supportsXtreamSqliteDataSource,
                            {
                                playlistId,
                                xtreamId,
                                contentType,
                                patch,
                            },
                            current
                        );
                    },
                    clearRecentItems: rxMethod<{ id: string }>(
                        pipe(
                            switchMap(async (playlist) => {
                                const current = captureRecentOwner(playlist.id);
                                const clear = async () => {
                                    if (!current()) return;
                                    await dataSource.clearRecentItems(
                                        playlist.id
                                    );
                                    publish(playlist.id, current, []);
                                };
                                try {
                                    if (runtime.supportsXtreamSqliteDataSource)
                                        await historyOrder.run(
                                            playlist.id,
                                            clear,
                                            playlist.id
                                        );
                                    else await clear();
                                } catch {
                                    // A refused edit leaves later explicit choices subscribed.
                                }
                            })
                        )
                    ),
                    removeRecentItem: rxMethod<{
                        itemId: number;
                        contentType?: 'live' | 'movie' | 'series';
                        playlistId: string;
                    }>(
                        pipe(
                            switchMap(async (item) => {
                                try {
                                    const current = captureRecentOwner(
                                        item.playlistId
                                    );
                                    const { removeXtreamRecent } =
                                        await recentOperations();
                                    if (!current()) return;
                                    const items = await removeXtreamRecent(
                                        dataSource,
                                        item
                                    );
                                    publish(item.playlistId, current, items);
                                } catch {
                                    // A refused edit leaves later explicit choices subscribed.
                                }
                            })
                        )
                    ),
                };
            }
        )
    );
};
