import type { EpgItem, Playlist } from '@iptvnator/shared/interfaces';
import { stalkerSessionFingerprint } from '@iptvnator/shared/interfaces/stalker-session';

/**
 * Temporary rollback kill switch: set
 * `localStorage['iptvnator.stalkerRowEpgCache'] = 'off'` to ask the portal
 * again on every load of the rows, as before. Remove within two releases.
 */
export const STALKER_ROW_EPG_CACHE_KILL_SWITCH_KEY =
    'iptvnator.stalkerRowEpgCache';

const ANSWER_TTL_MS = 60 * 1000;
/** Failed and empty answers: long enough not to hammer, short to recover. */
const EMPTY_TTL_MS = 30 * 1000;

interface StalkerRowEpgRequest {
    readonly playlist: Playlist;
    readonly channelId: string;
    /** Entries asked for; a wider window is a different question. */
    readonly size: number;
    readonly offsetMinutes: number;
    /** `EpgSourceSettingsService.revision()`; an older answer is retired. */
    readonly revision: number;
    readonly fetch: () => Promise<EpgItem[]>;
}

interface StalkerRowEpgEntry {
    readonly revision: number;
    readonly startedAt: number;
    readonly answer: Promise<EpgItem[]>;
    settled?: { readonly at: number; readonly items: EpgItem[] };
}

/**
 * Short-lived raw `get_short_epg` answers for the "now playing" rows of
 * Favorites, Recently viewed and the dashboard. The rows pick the programme
 * on air from the raw items on every load, so the display offset stays live.
 */
export class StalkerRowEpgCache {
    private readonly entries = new Map<string, StalkerRowEpgEntry>();

    clear(): void {
        this.entries.clear();
    }

    /** Resolves to an empty list when the portal request fails. */
    load(request: StalkerRowEpgRequest): Promise<EpgItem[]> {
        if (!isStalkerRowEpgCacheEnabled()) {
            return request.fetch();
        }

        // The endpoint and account are part of the source: an edited
        // playlist keeps its id but must not see the old portal's guide.
        const key = JSON.stringify([
            request.playlist._id,
            stalkerSessionFingerprint(request.playlist),
            request.channelId,
            request.size,
        ]);
        const known = this.entries.get(key);
        if (known && isReusable(known, request)) {
            return known.answer;
        }

        const entry: StalkerRowEpgEntry = {
            revision: request.revision,
            startedAt: Date.now(),
            answer: request
                .fetch()
                .catch((): EpgItem[] => [])
                .then((items) => {
                    entry.settled = { at: Date.now(), items };
                    return items;
                }),
        };
        this.dropExpired(entry.startedAt);
        this.entries.set(key, entry);
        return entry.answer;
    }

    /** The cache lives as long as the app; keep only what can still be used. */
    private dropExpired(now: number): void {
        for (const [key, { settled, startedAt }] of this.entries) {
            if (now - (settled?.at ?? startedAt) >= ANSWER_TTL_MS) {
                this.entries.delete(key);
            }
        }
    }
}

function isReusable(
    entry: StalkerRowEpgEntry,
    { revision, offsetMinutes }: StalkerRowEpgRequest
): boolean {
    if (entry.revision !== revision) {
        return false;
    }

    const now = Date.now();
    if (!entry.settled) {
        return now - entry.startedAt < ANSWER_TTL_MS;
    }

    const { at, items } = entry.settled;
    if (now - at >= (items.length > 0 ? ANSWER_TTL_MS : EMPTY_TTL_MS)) {
        return false;
    }

    // Rows ask for the current programme only. Once it ends, the kept answer
    // has nothing to show while the portal already returns the next one.
    return !items.some((item) => {
        const stopMs = epgBoundaryMs(
            item.stop_timestamp,
            item.stop ?? item.end
        );
        const endsAt = (stopMs ?? 0) + offsetMinutes * 60 * 1000;
        return stopMs !== null && entry.startedAt < endsAt && endsAt <= now;
    });
}

function isStalkerRowEpgCacheEnabled(): boolean {
    try {
        return (
            globalThis.localStorage?.getItem(
                STALKER_ROW_EPG_CACHE_KILL_SWITCH_KEY
            ) !== 'off'
        );
    } catch {
        return true;
    }
}

/** Epoch ms of a portal EPG boundary: unix seconds when present, else the ISO text. */
export function epgBoundaryMs(
    timestamp: string | number | null | undefined,
    iso: string | null | undefined
): number | null {
    const seconds = Number(timestamp);
    if (Number.isFinite(seconds) && seconds > 0) {
        return seconds * 1000;
    }
    const parsed = Date.parse(iso ?? '');
    return Number.isFinite(parsed) ? parsed : null;
}
