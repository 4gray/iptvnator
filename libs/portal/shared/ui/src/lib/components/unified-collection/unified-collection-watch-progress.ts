import {
    computed,
    DestroyRef,
    effect,
    inject,
    signal,
    type Signal,
} from '@angular/core';
import {
    getPortalPlaybackProgressPercent,
    PORTAL_PLAYBACK_POSITIONS,
    resolvePortalSeriesWatchState,
    resolvePortalWatchState,
    type PortalCatalogItemProgress,
    type UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { observeActivityChanges } from '@iptvnator/services/activity-changes';
import {
    isStalkerInlineSeriesFlag,
    isStalkerSeriesFlag,
    isStalkerSeriesItem,
    type PlaybackPositionData,
    type StalkerPortalItem,
} from '@iptvnator/shared/interfaces';

/** What a collection card needs: movie rows by id, series that have any episode row. */
interface PlaylistPositions {
    readonly movies: ReadonlyMap<number, PlaybackPositionData>;
    readonly episodes: ReadonlySet<number>;
    /**
     * Series with any episode row, with the Stalker catalog each row names
     * (`null` for a row without one, which matches any catalog).
     */
    readonly series: ReadonlyMap<number, ReadonlySet<StalkerSeriesMode | null>>;
}

type StalkerSeriesMode = 'regular' | 'embedded' | 'lazy';

const NO_PROGRESS: PortalCatalogItemProgress = {};

function collectionItemNumericId(item: UnifiedCollectionItem): number | null {
    const raw = item.sourceType === 'stalker' ? item.stalkerId : item.xtreamId;
    if (raw === null || raw === undefined || String(raw).trim() === '')
        return null;
    const id = Number(String(raw).trim());
    return Number.isFinite(id) ? id : null;
}

function isSeriesItem(item: UnifiedCollectionItem): boolean {
    return (
        item.contentType === 'series' ||
        (item.sourceType === 'stalker' &&
            isStalkerSeriesItem(item.stalkerItem as StalkerPortalItem))
    );
}

/**
 * Which Stalker catalog a saved title belongs to, as the dashboard reads it
 * (`dashboardStalkerSeriesMode`): a portal can reuse a parent id across its
 * regular series and its VOD series catalogs.
 */
function stalkerSeriesMode(item: UnifiedCollectionItem): StalkerSeriesMode {
    const raw = item.stalkerItem as
        (StalkerPortalItem & { favoriteContentType?: string }) | undefined;
    if (
        item.contentType === 'series' &&
        (raw?.favoriteContentType === 'series' ||
            (raw?.favoriteContentType !== 'vod' &&
                !isStalkerSeriesItem(raw ?? {})))
    )
        return 'regular';
    return isStalkerSeriesFlag(raw?.is_series) ||
        isStalkerInlineSeriesFlag(raw?.series)
        ? 'lazy'
        : 'embedded';
}

export function indexPlaylistPositions(
    rows: readonly PlaybackPositionData[]
): PlaylistPositions {
    const movies = new Map<number, PlaybackPositionData>();
    const episodes = new Set<number>();
    const series = new Map<number, Set<StalkerSeriesMode | null>>();
    for (const row of rows) {
        if (row.contentType === 'vod') {
            movies.set(row.contentXtreamId, row);
            continue;
        }
        episodes.add(row.contentXtreamId);
        if (!Number.isFinite(row.seriesXtreamId)) continue;
        const id = row.seriesXtreamId as number;
        const identity = row.activityIdentity;
        const mode =
            identity?.provider === 'stalker' && identity.kind === 'episode'
                ? identity.mode
                : null;
        const modes = series.get(id) ?? new Set();
        modes.add(mode);
        series.set(id, modes);
    }
    return { movies, episodes, series };
}

/**
 * The same marks the catalog grid draws: a movie's progress and watched
 * state from its own row, a series as "started" when any episode has one
 * (a catalog card cannot tell a finished show without its episode list).
 */
export function collectionItemProgress(
    item: UnifiedCollectionItem,
    positions: PlaylistPositions | undefined,
    /**
     * Recently viewed only: older Xtream history rows name an episode rather
     * than its series. A favorite names its series, and an episode id can
     * equal another show's series id, so Favorites never take this fallback.
     */
    historyRows = false
): PortalCatalogItemProgress {
    const id = collectionItemNumericId(item);
    if (!positions || id === null || item.contentType === 'live')
        return NO_PROGRESS;
    if (isSeriesItem(item)) {
        const modes = positions.series.get(id);
        const started =
            (modes !== undefined &&
                (item.sourceType !== 'stalker' ||
                    modes.has(null) ||
                    modes.has(stalkerSeriesMode(item)))) ||
            (historyRows &&
                item.sourceType === 'xtream' &&
                positions.episodes.has(id));
        return started
            ? { watchState: resolvePortalSeriesWatchState(true) }
            : NO_PROGRESS;
    }
    const row = positions.movies.get(id);
    if (!row) return NO_PROGRESS;
    return {
        progress: getPortalPlaybackProgressPercent(row),
        watchState: resolvePortalWatchState(row),
    };
}

/**
 * Watch progress for the movies and series of a Favorites or Recently
 * viewed grid: one bulk read per playlist, again only when the set of
 * playlists changes, another window or device syncs progress, or the
 * profile switches. A playlist whose read fails shows its titles bare.
 */
export function createCollectionWatchProgress(
    items: Signal<readonly UnifiedCollectionItem[]>,
    mode: Signal<'favorites' | 'recent'>
) {
    const source = inject(PORTAL_PLAYBACK_POSITIONS, { optional: true });
    const playlistIds = computed(
        () =>
            [
                ...new Set(
                    items()
                        .filter(
                            (item) =>
                                item.sourceType !== 'm3u' &&
                                item.contentType !== 'live'
                        )
                        .map((item) => item.playlistId)
                ),
            ].sort(),
        {
            equal: (a, b) =>
                a.length === b.length && a.every((id, i) => id === b[i]),
        }
    );
    const revision = signal(0);
    const loaded = signal<ReadonlyMap<string, PlaylistPositions>>(new Map());
    const refresh = () => revision.update((value) => value + 1);

    effect((onCleanup) => {
        const ids = playlistIds();
        revision();
        if (!source || ids.length === 0) {
            loaded.set(new Map());
            return;
        }
        let current = true;
        onCleanup(() => {
            current = false;
        });
        void Promise.all(
            ids.map(async (id) => {
                try {
                    return [
                        id,
                        indexPlaylistPositions(
                            await source.getAllPlaybackPositions(id)
                        ),
                    ] as const;
                } catch {
                    return null;
                }
            })
        ).then((entries) => {
            if (!current) return;
            loaded.set(
                new Map(
                    entries.filter(
                        (entry): entry is NonNullable<typeof entry> =>
                            entry !== null
                    )
                )
            );
        });
    });

    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(observeActivityChanges(refresh));
    const resetForProfile = () => {
        loaded.set(new Map());
        refresh();
    };
    window.addEventListener('iptvnator-profile-switched', resetForProfile);
    destroyRef.onDestroy(() =>
        window.removeEventListener(
            'iptvnator-profile-switched',
            resetForProfile
        )
    );

    return {
        progressFor(item: UnifiedCollectionItem): PortalCatalogItemProgress {
            return collectionItemProgress(
                item,
                loaded().get(item.playlistId),
                mode() === 'recent'
            );
        },
        refresh,
    };
}
