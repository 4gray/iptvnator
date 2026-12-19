import {
    computed,
    DestroyRef,
    inject,
    Injectable,
    signal,
    type WritableSignal,
} from '@angular/core';
import {
    UnifiedFavoritesDataService,
    UnifiedRecentDataService,
} from '@iptvnator/portal/shared/data-access';
import {
    getUnifiedCollectionDetailNavigation,
    type UnifiedCollectionItem,
    type WorkspaceNavigationTarget,
} from '@iptvnator/portal/shared/util';
import { ParentalLockService } from '@iptvnator/services';
import {
    type ExploreKnownTitle,
    type ExploreStartPoint,
} from '@iptvnator/shared/tmdb-runtime';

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
 * Start points → TMDB ids, one by one so the start screen never waits on
 * TMDB; stops once `wanted` resolved. A miss is stored as null and hidden.
 */
export async function resolveExploreStartPoints(
    candidates: readonly ExploreStartPoint[],
    ids: WritableSignal<ReadonlyMap<string, number | null>>,
    wanted: number,
    resolve: (point: ExploreStartPoint) => Promise<number | null>
): Promise<void> {
    // Only these candidates count: ids kept from another profile's history
    // must not use up the quota.
    const resolved = () =>
        candidates.filter((candidate) => !!ids().get(candidate.key)).length;
    for (const point of candidates) {
        if (ids().has(point.key)) continue;
        if (resolved() >= wanted) return;
        const id = await resolve(point).catch(() => null);
        ids.update((map) => new Map(map).set(point.key, id));
    }
}

const LIBRARY_CHANGE_EVENTS = [
    'iptvnator-history-changed',
    'iptvnator-favorites-changed',
] as const;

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
    private readonly parentalLock = inject(ParentalLockService);
    private readonly targets = new Map<string, WorkspaceNavigationTarget>();
    private loaded: {
        generation: string;
        titles: Promise<ExploreKnownTitle[]>;
    } | null = null;
    private readonly profileSwitches = signal(0);

    /**
     * Changes with the parental lock and on a profile switch: what may show,
     * and whose history it is, change with it.
     */
    readonly generation = computed(
        () => `${this.parentalLock.version()}:${this.profileSwitches()}`
    );

    constructor() {
        const switched = () => this.profileSwitches.update((n) => n + 1);
        // Watching or favoriting elsewhere makes the snapshot stale; the next
        // visit to Explore reads it again.
        const stale = () => (this.loaded = null);
        window.addEventListener('iptvnator-profile-switched', switched);
        for (const name of LIBRARY_CHANGE_EVENTS)
            window.addEventListener(name, stale);
        inject(DestroyRef).onDestroy(() => {
            window.removeEventListener('iptvnator-profile-switched', switched);
            for (const name of LIBRARY_CHANGE_EVENTS)
                window.removeEventListener(name, stale);
        });
    }

    /**
     * Known titles for the current generation: shared while it holds, loaded
     * again after a change, so a relock withholds titles again and another
     * profile never sees this one's history.
     */
    current(): Promise<ExploreKnownTitle[]> {
        const generation = this.generation();
        if (this.loaded?.generation !== generation)
            this.loaded = {
                generation,
                titles: this.load().catch(() => []),
            };
        return this.loaded.titles;
    }

    /** History first, so a watched title keeps its `viewedAt`. */
    async load(): Promise<ExploreKnownTitle[]> {
        const [recents, favorites] = await Promise.all([
            this.recents.getRecentItems('all').catch(() => []),
            this.favorites.getFavorites('all').catch(() => []),
        ]);
        this.targets.clear();
        const openable = [...recents, ...favorites].filter((item) => {
            if (item.contentType === 'live' || this.isWithheld(item))
                return false;
            const target = getUnifiedCollectionDetailNavigation(item);
            if (target && !this.targets.has(item.uid))
                this.targets.set(item.uid, target);
            return target !== null;
        });
        return toExploreKnownTitles(openable);
    }

    /** A title the parental lock withholds is never shown or matched. */
    private isWithheld(item: UnifiedCollectionItem): boolean {
        const series = item.contentType === 'series';
        if (item.sourceType === 'xtream')
            return this.parentalLock.isXtreamCategoryLocked(
                item.playlistId,
                series ? 'series' : 'movies',
                Number(item.categoryId)
            );
        if (item.sourceType === 'stalker')
            return this.parentalLock.isStalkerCategoryLocked(
                item.playlistId,
                series ? 'series' : 'vod',
                item.categoryId
            );
        return false;
    }

    /** Where a known title opens, by its uid. */
    target(uid: string): WorkspaceNavigationTarget | null {
        return this.targets.get(uid) ?? null;
    }
}
