/**
 * Sports (Settings → Labs → Sports): matches in the imported XMLTV guide and
 * the user's channels that carry them. Runs in the read-only EPG worker,
 * like Explore "On air", so a scan of a large guide never blocks Electron's
 * main thread.
 */
import type BetterSqlite3 from 'better-sqlite3';
import type {
    ElectronBridgeSportsGuideRequest,
    SportsGuideResponse,
} from '@iptvnator/shared/interfaces';
import { rematchSportsCatalog, sportsGuideData } from './sports/guide-data';
import { buildSportsGuide } from './sports/guide-view';
import type { SportsCatalogOptions } from './sports/sports.types';

/** A scan nobody asked for in this long is dropped. */
const SCAN_IDLE_MS = 15 * 60 * 1000;
/** Yesterday, today and tomorrow, plus one window across a midnight. */
const SCAN_CACHE_SIZE = 4;

/** `IPTVNATOR_DISABLE_SPORTS_SCAN_REUSE=1`: one window, dropped by any commit. */
function reusesScans(): boolean {
    return process.env['IPTVNATOR_DISABLE_SPORTS_SCAN_REUSE'] !== '1';
}

/** The request plus the lock state the main process holds for this moment. */
export type SportsGuideWorkerRequest = ElectronBridgeSportsGuideRequest & {
    /** This worker gets no lock updates, so main sends the state each time. */
    parentalLockActive?: boolean;
};

interface ScanEntry {
    sqlite: BetterSqlite3.Database;
    /** The guide the programmes were read from. */
    guideKey: string;
    /** The channel catalog the bindings were read from. */
    catalogKey: string;
    usedAt: number;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the engine's untyped scan result
    data: any;
}

/** One entry per requested window, the most recently used last. */
const scanCache = new Map<string, ScanEntry>();

/** Changes when a guide import added programmes; `id` is AUTOINCREMENT. */
function guideRevision(sqlite: BetterSqlite3.Database): number {
    const row = sqlite
        .prepare('SELECT max(id) AS id FROM epg_programs')
        .get() as { id: number | null } | undefined;
    return row?.id ?? 0;
}

/**
 * Changes when another connection commits anything to the attached catalog:
 * a category lock, a channel edit, a manual guide binding, but also a viewed
 * channel. Only the channel bindings and lock results depend on it, so they
 * are read again while the programme scan is kept. This worker only reads,
 * so its own work never moves the counter.
 */
function catalogRevision(sqlite: BetterSqlite3.Database): unknown {
    const schemas = sqlite.pragma('database_list') as { name: string }[];
    if (schemas.some((row) => row.name === 'catalog')) {
        return sqlite.pragma('catalog.data_version', { simple: true });
    }
    return undefined;
}

function dropIdleScans(nowMs: number): void {
    for (const [window, entry] of scanCache) {
        if (nowMs - entry.usedAt >= SCAN_IDLE_MS) scanCache.delete(window);
    }
    const size = reusesScans() ? SCAN_CACHE_SIZE : 1;
    while (scanCache.size > size) {
        scanCache.delete(scanCache.keys().next().value as string);
    }
}

function scanData(
    sqlite: BetterSqlite3.Database,
    request: SportsGuideWorkerRequest,
    nowMs: number
): unknown {
    const catalog: SportsCatalogOptions = {
        // A missing state withholds, as a newly added surface must.
        lockActive: request.parentalLockActive !== false,
        lockedM3uGroups: request.lockedM3uGroups,
        withhold: request.withholdCatalog === true,
    };
    const window = `${request.fromMs}:${request.toMs}`;
    const guideKey = JSON.stringify([
        guideRevision(sqlite),
        sqlite.pragma('data_version', { simple: true }),
    ]);
    const catalogKey = JSON.stringify([catalog, catalogRevision(sqlite)]);
    const held = scanCache.get(window);
    scanCache.delete(window);
    let entry: ScanEntry;
    if (
        !request.refresh &&
        held?.sqlite === sqlite &&
        held.guideKey === guideKey &&
        (held.catalogKey === catalogKey || reusesScans()) &&
        nowMs - held.usedAt < SCAN_IDLE_MS
    ) {
        entry = held;
        if (entry.catalogKey !== catalogKey) {
            // The programmes are the same: only the user's channels moved.
            rematchSportsCatalog(sqlite, entry.data, catalog);
            entry.catalogKey = catalogKey;
        }
        entry.usedAt = nowMs;
    } else {
        const data = sportsGuideData(
            sqlite,
            {
                from: new Date(request.fromMs),
                to: new Date(request.toMs),
            },
            catalog
        );
        entry = { sqlite, guideKey, catalogKey, usedAt: nowMs, data };
    }
    scanCache.set(window, entry);
    dropIdleScans(nowMs);
    return entry.data;
}

/** The sports guide for a request the main process already sanitised. */
export function findSportsGuide(
    sqlite: BetterSqlite3.Database,
    request: SportsGuideWorkerRequest,
    nowMs = Date.now()
): SportsGuideResponse {
    return buildSportsGuide(scanData(sqlite, request, nowMs), request);
}
