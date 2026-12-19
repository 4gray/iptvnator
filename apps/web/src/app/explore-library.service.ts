import { inject, Injectable } from '@angular/core';
import {
    UnifiedFavoritesDataService,
    UnifiedRecentDataService,
} from '@iptvnator/portal/shared/data-access';
import {
    getUnifiedCollectionDetailNavigation,
    type UnifiedCollectionItem,
    type WorkspaceNavigationTarget,
} from '@iptvnator/portal/shared/util';
import type { ExploreKnownTitle } from '@iptvnator/services';

/** Collection rows → known titles; live rows and rows without a name drop. */
export function toExploreKnownTitles(
    items: readonly UnifiedCollectionItem[]
): ExploreKnownTitle[] {
    const known: ExploreKnownTitle[] = [];
    const seen = new Set<string>();
    for (const item of items) {
        if (
            item.contentType === 'live' ||
            !item.name?.trim() ||
            seen.has(item.uid)
        )
            continue;
        seen.add(item.uid);
        known.push({
            uid: item.uid,
            sourceType: item.sourceType,
            type: item.contentType,
            title: item.name,
            playlistId: item.playlistId,
            playlistName: item.playlistName,
            imageUrl: item.posterUrl ?? item.logo ?? null,
            // The id stored beside it is unvetted; only the year is used.
            year: item.xtreamIdentity?.releaseYear ?? null,
            ...(item.viewedAt ? { viewedAt: item.viewedAt } : {}),
        });
    }
    return known;
}

/**
 * What Explore knows the user has beyond the Xtream catalogs: movies and
 * series in the watch history and favorites of every source type. Only
 * items the app can open on their own details page count, so every match
 * can offer Play.
 */
@Injectable({ providedIn: 'root' })
export class ExploreLibraryService {
    private readonly recents = inject(UnifiedRecentDataService);
    private readonly favorites = inject(UnifiedFavoritesDataService);
    private readonly targets = new Map<string, WorkspaceNavigationTarget>();

    /** History first, so a watched title keeps its `viewedAt`. */
    async load(): Promise<ExploreKnownTitle[]> {
        const [recents, favorites] = await Promise.all([
            this.recents.getRecentItems('all').catch(() => []),
            this.favorites.getFavorites('all').catch(() => []),
        ]);
        this.targets.clear();
        const openable = [...recents, ...favorites].filter((item) => {
            if (item.contentType === 'live') return false;
            const target = getUnifiedCollectionDetailNavigation(item);
            if (target && !this.targets.has(item.uid))
                this.targets.set(item.uid, target);
            return target !== null;
        });
        return toExploreKnownTitles(openable);
    }

    /** Where a known title opens, by its uid. */
    target(uid: string): WorkspaceNavigationTarget | null {
        return this.targets.get(uid) ?? null;
    }
}
