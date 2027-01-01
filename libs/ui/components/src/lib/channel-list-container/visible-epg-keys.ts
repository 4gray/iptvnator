import { Injectable } from '@angular/core';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { Subject } from 'rxjs';
import { isM3uChannelListFastPathEnabled } from './epg-enrichment.util';

/**
 * Temporary rollback kill switch: set
 * `localStorage['m3u-channel-list:epg-visible-rows'] = 'off'` to ask for the
 * current programme of every channel in the list again, as releases up to
 * 0.25 did. Scheduled for removal within two releases.
 */
export const M3U_VISIBLE_ROWS_EPG_KILL_SWITCH_KEY =
    'm3u-channel-list:epg-visible-rows';

export function isVisibleRowsEpgEnabled(): boolean {
    if (!isM3uChannelListFastPathEnabled()) return false;
    try {
        return (
            globalThis.localStorage?.getItem(
                M3U_VISIBLE_ROWS_EPG_KILL_SWITCH_KEY
            ) !== 'off'
        );
    } catch {
        return true;
    }
}

/** Rows settle for this long before their programmes are requested. */
export const VISIBLE_EPG_FETCH_DEBOUNCE_MS = 120;
/** Past this many entries a merge keeps only the rows on screen. */
export const VISIBLE_EPG_MAP_LIMIT = 2_000;

/**
 * The EPG lookup keys of the channel rows rendered right now. Each row
 * registers its key while it exists, so every list view (virtual or not)
 * reports the same way and the container asks the guide for those channels
 * only, instead of the whole playlist.
 */
@Injectable()
export class VisibleEpgKeys {
    private readonly counts = new Map<string, number>();
    /** Emits whenever the set of rendered keys changed. */
    readonly changes = new Subject<void>();

    add(key: string): void {
        const count = this.counts.get(key) ?? 0;
        this.counts.set(key, count + 1);
        if (count === 0) this.changes.next();
    }

    remove(key: string): void {
        const count = this.counts.get(key) ?? 0;
        if (count > 1) {
            this.counts.set(key, count - 1);
        } else if (count === 1) {
            this.counts.delete(key);
            this.changes.next();
        }
    }

    keys(): string[] {
        return [...this.counts.keys()];
    }
}

type EpgMap = Map<string, EpgProgram | null>;

/** Rendered keys the map has no answer for yet (`null` is an answer). */
export function missingEpgKeys(
    wanted: readonly string[],
    epgMap: ReadonlyMap<string, EpgProgram | null>
): string[] {
    return wanted.filter((key) => !epgMap.has(key));
}

/**
 * Adds a lookup's answer to the map. A requested key the lookup left out
 * becomes `null`, so it is not asked again on every scroll. A map past the
 * limit sheds the rows that are no longer rendered.
 */
export function mergeVisibleEpg(
    current: ReadonlyMap<string, EpgProgram | null>,
    requested: readonly string[],
    answer: ReadonlyMap<string, EpgProgram | null>,
    wanted: readonly string[]
): EpgMap {
    const merged: EpgMap = new Map();
    if (current.size > VISIBLE_EPG_MAP_LIMIT) {
        for (const key of wanted) {
            if (current.has(key)) merged.set(key, current.get(key) ?? null);
        }
    } else {
        current.forEach((program, key) => merged.set(key, program));
    }
    for (const key of requested) merged.set(key, answer.get(key) ?? null);
    return merged;
}
