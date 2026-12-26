import type { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import {
    collectionEpgKey,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';

/**
 * Temporary: `localStorage['iptvnator.collectionEpgBatch'] = 'off'` reads each
 * row's schedule again. Remove by the release in
 * `tools/kill-switches/kill-switches.json`.
 */
const EPG_BATCH_KILL_SWITCH_KEY = 'iptvnator.collectionEpgBatch';

export interface M3uCurrentProgramsSource {
    readonly bridge: Pick<
        EpgRuntimeBridgeService,
        'supportsCurrentProgramBatch' | 'getCurrentProgramsBatch'
    >;
    /** The load's clock, already in the provider's EPG clock. */
    readonly nowMs: number;
    /** One row's schedule, without the batch endpoint or with it off. */
    readonly loadSchedule: (epgKey: string) => Promise<EpgProgram[]>;
    readonly pickCurrent: (programs: EpgProgram[]) => EpgProgram | null;
    /** Settles with `null` when the read rejects or takes too long. */
    readonly orNull: <T>(read: Promise<T>) => Promise<T | null>;
}

/**
 * "On now" for the M3U rows of a collection, in one read for all of them.
 * No source scope is passed: these rows come from different playlists and
 * never limited the guide to one source. Every requested key gets an entry,
 * `null` when nothing is airing or the read failed.
 */
export async function loadM3uCurrentPrograms(
    items: readonly UnifiedCollectionItem[],
    epgMap: Map<string, EpgProgram | null>,
    source: M3uCurrentProgramsSource
): Promise<void> {
    const keys = uniqueM3uLiveKeys(items);
    if (keys.length === 0) return;

    const { bridge, nowMs, pickCurrent } = source;
    if (!bridge.supportsCurrentProgramBatch || isBatchDisabled()) {
        await Promise.all(
            keys.map(async (key) => {
                epgMap.set(key, pickCurrent(await source.loadSchedule(key)));
            })
        );
        return;
    }

    const programs = await source.orNull(
        bridge.getCurrentProgramsBatch(keys, { nowMs })
    );
    for (const key of keys) {
        const program = programs?.[key];
        // The query counts the stop instant as airing; the rows do not.
        epgMap.set(key, program ? pickCurrent([program]) : null);
    }
}

function uniqueM3uLiveKeys(items: readonly UnifiedCollectionItem[]): string[] {
    const keys = new Set<string>();
    for (const item of items) {
        if (item.sourceType !== 'm3u' || item.contentType !== 'live') continue;
        const key = collectionEpgKey(item);
        if (key) keys.add(key);
    }
    return [...keys];
}

function isBatchDisabled(): boolean {
    try {
        return localStorage.getItem(EPG_BATCH_KILL_SWITCH_KEY) === 'off';
    } catch {
        return false;
    }
}
