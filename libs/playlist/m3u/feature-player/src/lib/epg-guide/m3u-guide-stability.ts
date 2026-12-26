import { computed, Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { debounceTime, EMPTY, Observable, scan } from 'rxjs';

/**
 * The guide drops every loaded programme when its channel list or `revision`
 * changes. The playlist meta gets a new object on every recorded channel play,
 * so whatever the list derives from it is compared by content here.
 *
 * Rollback: `localStorage['m3u-guide:keep-programmes'] = 'off'` restores the
 * reload on every meta change, which was also the only refresh after an import.
 * It is read when the player page opens.
 */
export const M3U_GUIDE_KEEP_PROGRAMMES_KILL_SWITCH_KEY =
    'm3u-guide:keep-programmes';

/** Same delay as the channel list, so an import's burst reloads once. */
export const M3U_GUIDE_EPG_REFRESH_DEBOUNCE_MS = 2000;

function isKeepProgrammesEnabled(): boolean {
    try {
        return (
            globalThis.localStorage?.getItem(
                M3U_GUIDE_KEEP_PROGRAMMES_KILL_SWITCH_KEY
            ) !== 'off'
        );
    } catch {
        return true;
    }
}

function computedByContent<T>(
    read: () => T,
    sameContent: (a: T, b: T) => boolean
): Signal<T> {
    const enabled = isKeepProgrammesEnabled();
    return computed(read, { equal: (a, b) => enabled && sameContent(a, b) });
}

/** The two meta fields that decide which channels the guide may show. */
export function createM3uGuideMeta(
    meta: () => PlaylistMeta | null | undefined
): {
    readonly id: Signal<string | undefined>;
    readonly hiddenGroups: Signal<ReadonlySet<string>>;
} {
    return {
        id: computedByContent(() => meta()?._id, Object.is),
        hiddenGroups: computedByContent<ReadonlySet<string>>(
            () => new Set(meta()?.hiddenGroupTitles ?? []),
            (a, b) => a.size === b.size && [...a].every((title) => b.has(title))
        ),
    };
}

/** Favorite keys that keep their reference while the keys stay the same. */
export function createM3uGuideFavoriteKeys(
    favoriteKeys: () => readonly string[] | undefined
): Signal<readonly string[]> {
    return computedByContent(
        () => favoriteKeys() ?? [],
        (a, b) =>
            a.length === b.length && a.every((key, index) => key === b[index])
    );
}

/**
 * Moves once per burst of stored-guide changes (import, manual mapping), and
 * at once when stored programmes were deleted (an EPG source was removed).
 */
export function createM3uGuideRevision(
    epgDataRefreshed$: Observable<void>,
    clearRevision: Signal<number>
): Signal<number> {
    const enabled = isKeepProgrammesEnabled();
    const refreshes = toSignal(
        (enabled ? epgDataRefreshed$ : EMPTY).pipe(
            debounceTime(M3U_GUIDE_EPG_REFRESH_DEBOUNCE_MS),
            scan((count) => count + 1, 0)
        ),
        { initialValue: 0 }
    );
    // Both counters only grow, so the sum changes with either of them.
    return computed(() => (enabled ? refreshes() + clearRevision() : 0));
}
