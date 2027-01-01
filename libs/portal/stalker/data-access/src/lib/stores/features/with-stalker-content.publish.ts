import { patchState } from '@ngrx/signals';
import { StalkerContentItem } from '../../models';
import { stalkerWithheldRowKey, toStalkerItvChannel } from '../utils';
import type { StalkerContentParams } from './with-stalker-content.page';
import { StalkerContentRuntime } from './with-stalker-content.runtime';
import {
    catalogWindowKey,
    dedupeContentById,
    stalkerPlaylistKey,
} from './with-stalker-content.state';

export interface StalkerContentPage {
    params: StalkerContentParams;
    /** The portal's rows, withheld ones included. */
    rawItems: StalkerContentItem[];
    /** The rows that may be shown. */
    newItems: StalkerContentItem[];
    /** The portal's `total_items`. */
    totalItems: number;
    isCurrentRequest: () => boolean;
}

interface PageProgress {
    page: StalkerContentPage;
    playlistKey: string | null;
    newWithheldCount: number;
}

/** Publishes one received page; answers what the resource holds. */
export function publishStalkerContentPage(
    runtime: StalkerContentRuntime,
    page: StalkerContentPage
): StalkerContentItem[] {
    const { params } = page;
    const playlistKey = stalkerPlaylistKey(params.currentPlaylist);
    const progress: PageProgress = {
        page,
        playlistKey,
        newWithheldCount: countNewWithheld(runtime, page, playlistKey),
    };
    if (params.contentType === 'itv' || params.contentType === 'radio') {
        publishChannelPage(runtime, progress);
        return page.newItems;
    }
    return publishCatalogPage(runtime, progress);
}

function countNewWithheld(
    runtime: StalkerContentRuntime,
    { params, rawItems, newItems }: StalkerContentPage,
    playlistKey: string | null
): number {
    const listKey = JSON.stringify([
        playlistKey,
        params.contentType,
        params.category,
        params.search,
        params.sortBy,
    ]);
    if (params.pageIndex === 1 || runtime.withheldSeenKey !== listKey) {
        runtime.withheldSeenKey = listKey;
        runtime.withheldSeenIds.clear();
    }
    let newWithheldCount = 0;
    if (newItems.length < rawItems.length) {
        const kept = new Set(newItems);
        for (const item of rawItems) {
            if (kept.has(item)) {
                continue;
            }
            const id = stalkerWithheldRowKey(item);
            if (!runtime.withheldSeenIds.has(id)) {
                runtime.withheldSeenIds.add(id);
                newWithheldCount += 1;
            }
        }
    }
    return newWithheldCount;
}

/**
 * A page made only of withheld rows would leave the list unchanged;
 * request the next one so unlocked rows further on still load.
 */
function skipWithheldPage(
    runtime: StalkerContentRuntime,
    { page, newWithheldCount }: PageProgress,
    hasMore: boolean
): void {
    if (!hasMore || page.newItems.length > 0 || newWithheldCount === 0) {
        return;
    }
    queueMicrotask(() => {
        if (page.isCurrentRequest()) {
            // `page` belongs to the selection
            // feature; the facade composes
            // its setter ahead of this one.
            runtime.store.setPage?.(page.params.pageIndex);
        }
    });
}

function publishChannelPage(
    runtime: StalkerContentRuntime,
    progress: PageProgress
): void {
    const { store } = runtime;
    const { page, playlistKey, newWithheldCount } = progress;
    const { params, rawItems, newItems } = page;
    const channels = newItems.map(toStalkerItvChannel);
    const existingChannels =
        params.contentType === 'itv'
            ? store.itvChannels()
            : store.radioChannels();
    const nextChannels =
        params.pageIndex === 1
            ? channels
            : dedupeContentById([...existingChannels, ...channels]).map(
                  toStalkerItvChannel
              );

    const livePageKey = JSON.stringify([
        playlistKey,
        params.contentType,
        params.category,
        params.pageIndex,
    ]);
    // Cache readiness can replay the current censored page.
    // A different page adding no ids is a stalled portal.
    const replay = livePageKey === runtime.lastLivePageKey;
    runtime.lastLivePageKey = livePageKey;
    const hasMoreChannels =
        rawItems.length > 0 &&
        (params.pageIndex === 1 ||
            replay ||
            newWithheldCount > 0 ||
            nextChannels.length > existingChannels.length) &&
        nextChannels.length + runtime.withheldSeenIds.size < page.totalItems;
    patchState(store, {
        totalCount: page.totalItems,
        paginatedContent: newItems,
        contentError: null,
        ...(params.contentType === 'itv'
            ? {
                  itvChannels: nextChannels,
                  itvChannelsSource: {
                      playlistKey,
                      category: String(params.category ?? '*'),
                  },
              }
            : { radioChannels: nextChannels }),
        hasMoreChannels,
    });
    skipWithheldPage(runtime, progress, hasMoreChannels);
}

/**
 * VOD/series pages accumulate into one continuous list for the
 * infinite-scroll grid; page 1 replaces it.
 */
function publishCatalogPage(
    runtime: StalkerContentRuntime,
    progress: PageProgress
): StalkerContentItem[] {
    const { store } = runtime;
    const { page, newWithheldCount } = progress;
    const { params, newItems } = page;
    const previousContent = store.paginatedContent();
    const nextContent =
        params.pageIndex === 1
            ? newItems
            : dedupeContentById([...previousContent, ...newItems]);
    // An append that adds no unique items is
    // the practical end of the list even when
    // the portal's total_items claims more
    // (dedup after mid-list mutations can
    // leave the unique list short forever) —
    // clamp the total so hasMoreContent turns
    // false instead of requesting past the
    // end on every scroll crossing.
    const appendStalled =
        params.pageIndex > 1 &&
        newWithheldCount === 0 &&
        nextContent.length <= previousContent.length;
    // Withheld rows count against the portal's
    // total, or the grid would keep asking for
    // pages the lock will never let it show.
    const totalCount = appendStalled
        ? nextContent.length
        : Math.max(0, page.totalItems - runtime.withheldSeenIds.size);

    patchState(store, {
        totalCount,
        paginatedContent: nextContent,
        contentError: null,
        appendError: null,
        hasMoreChannels: false,
    });
    runtime.latestCatalogWindow = {
        key: catalogWindowKey(params),
        page: params.pageIndex - 1,
        rows: nextContent,
    };
    skipWithheldPage(runtime, progress, nextContent.length < totalCount);
    return nextContent;
}
