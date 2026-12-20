import { DestroyRef, inject, Injector, signal } from '@angular/core';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import {
    getXtreamVodInfo,
    isXtreamAccountPlaylist,
    readProviderText,
    type PortalActivityItem,
    type PortalAddedItem,
} from '@iptvnator/shared/interfaces';
import { DashboardDataService } from './dashboard-data.service';

export interface DashboardAddedArtwork {
    readonly backdrops: string[];
    readonly posters: string[];
}

function imageUrls(values: unknown[]): string[] {
    return values
        .filter((value) => typeof value === 'string')
        .map(readProviderText)
        .filter((url): url is string => !!url);
}

function detailArtwork(info: {
    backdrop_path?: unknown;
    movie_image?: unknown;
    cover_big?: unknown;
    cover?: unknown;
}): DashboardAddedArtwork {
    const wide = info.backdrop_path;
    return {
        backdrops: imageUrls(Array.isArray(wide) ? wide : [wide]),
        posters: imageUrls([info.movie_image, info.cover_big, info.cover]),
    };
}

/**
 * Only the visible, otherwise blank hero slide needs a detail request.
 * Keep results local to this visit and the exact catalog row, so a late
 * response cannot decorate a replacement with a reused provider id.
 */
export function createDashboardAddedArtwork() {
    const data = inject(DashboardDataService);
    const injector = inject(Injector);
    const controller = new AbortController();
    inject(DestroyRef).onDestroy(() => controller.abort());
    const attempted = new WeakSet<PortalAddedItem>();
    const results = signal(
        new Map<PortalActivityItem, DashboardAddedArtwork>()
    );

    async function request(item: PortalAddedItem): Promise<void> {
        const id = Number(item.xtream_id);
        if (
            attempted.has(item) ||
            item.source !== 'xtream' ||
            item.type === 'live' ||
            !Number.isSafeInteger(id) ||
            id <= 0
        ) {
            return;
        }
        const playlist = data
            .playlists()
            .find((p) => p._id === item.playlist_id);
        if (!playlist || !isXtreamAccountPlaylist(playlist)) return;

        attempted.add(item);
        const api = injector.get(XtreamApiService);
        const options = { signal: controller.signal, suppressErrorLog: true };
        try {
            const info =
                item.type === 'series'
                    ? (await api.getSeriesInfo(playlist, id, options))?.info
                    : getXtreamVodInfo(
                          await api.getVodInfo(playlist, id, options)
                      );
            if (!info || options.signal.aborted) return;
            const artwork = detailArtwork(info);
            results.update((current) => new Map(current).set(item, artwork));
        } catch {
            // Leave the gradient in place. Do not retry on each rotation.
        }
    }

    return { request, get: (item: PortalActivityItem) => results().get(item) };
}
