import { effect, Signal, untracked } from '@angular/core';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import type { UnifiedLiveEpgMap } from './unified-live-epg-map';

/** A selection re-asks what is on in the rail only past this age. */
const LIVE_EPG_ROWS_MAX_AGE_MS = 60_000;

/**
 * Temporary: `localStorage['iptvnator.collectionEpgFreshness'] = 'off'` treats
 * every load as old, so each selection and list change asks again. Remove by
 * the release in `tools/kill-switches/kill-switches.json`.
 */
const EPG_FRESHNESS_KILL_SWITCH_KEY = 'iptvnator.collectionEpgFreshness';

/** Which rows the last "now playing" load asked for, and when. */
interface UnifiedLiveEpgLoadState {
    mark(items: UnifiedCollectionItem[]): void;
    reset(): void;
    isFresh(): boolean;
    /** Whether these are the loaded rows, only reordered or replayed. */
    isReorder(items: UnifiedCollectionItem[]): boolean;
}

export function createUnifiedLiveEpgLoadState(): UnifiedLiveEpgLoadState {
    let rows: UnifiedCollectionItem[] | null = null;
    let loadedAtMs = 0;
    return {
        mark(items): void {
            rows = items;
            loadedAtMs = Date.now();
        },
        reset(): void {
            rows = null;
        },
        isFresh(): boolean {
            // A negative age means the system clock was set back.
            const ageMs = Date.now() - loadedAtMs;
            return (
                rows !== null &&
                ageMs >= 0 &&
                ageMs <= LIVE_EPG_ROWS_MAX_AGE_MS &&
                !isFreshnessDisabled()
            );
        },
        isReorder(items): boolean {
            // The very same array comes back only when the guide was turned
            // off and on in between, which has to load again.
            if (!rows || rows === items || rows.length !== items.length) {
                return false;
            }
            const loaded = new Map(rows.map((row) => [row.uid, row]));
            return items.every((item) => isSameRow(loaded.get(item.uid), item));
        },
    };
}

/**
 * When the rail asks for "now playing" again: on a changed list, and on a
 * selection once the loaded programmes are older than a minute. A load costs
 * one provider or IPC request per row, so nothing else the selection writes
 * may trigger it. Must run in an injection context.
 */
export function setupUnifiedLiveEpgRefresh(options: {
    items: Signal<UnifiedCollectionItem[]>;
    activeUid: Signal<string | null>;
    visibility: { readonly any: boolean };
    programs: UnifiedLiveEpgMap;
}): void {
    const { programs, visibility } = options;

    effect(() => {
        const items = options.items();
        if (!visibility.any) {
            programs.clear();
            return;
        }
        // The resolver reads the display offset synchronously; the map has
        // its own effect for a changed offset.
        untracked(() => programs.loadChanged(items));
    });

    effect(() => {
        if (!options.activeUid()) return;
        untracked(() => {
            if (visibility.any) programs.refreshStale(options.items());
        });
    });
}

function isFreshnessDisabled(): boolean {
    try {
        return localStorage.getItem(EPG_FRESHNESS_KILL_SWITCH_KEY) === 'off';
    } catch {
        return false;
    }
}

/** Playing a channel only moves its row and stamps a new `viewedAt`. */
function isSameRow(
    loaded: UnifiedCollectionItem | undefined,
    item: UnifiedCollectionItem
): boolean {
    if (!loaded) return false;
    if (loaded === item) return true;
    const keys = new Set([...Object.keys(loaded), ...Object.keys(item)]) as Set<
        keyof UnifiedCollectionItem
    >;
    keys.delete('viewedAt');
    return [...keys].every((key) => loaded[key] === item[key]);
}
