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
import { sportsGuideData } from './sports/guide-data';
import { buildSportsGuide } from './sports/guide-view';
import type { SportsCatalogOptions } from './sports/sports.types';

/** One scan serves every filter change within this long. */
const SCAN_CACHE_MS = 5 * 60 * 1000;

/** The request plus the lock state the main process holds for this moment. */
export type SportsGuideWorkerRequest = ElectronBridgeSportsGuideRequest & {
    /** This worker gets no lock updates, so main sends the state each time. */
    parentalLockActive?: boolean;
};

let scanCache: {
    sqlite: BetterSqlite3.Database;
    key: string;
    at: number;
    data: unknown;
} | null = null;

/** Changes when a guide import added programmes; `id` is AUTOINCREMENT. */
function guideRevision(sqlite: BetterSqlite3.Database): number {
    const row = sqlite
        .prepare('SELECT max(id) AS id FROM epg_programs')
        .get() as { id: number | null } | undefined;
    return row?.id ?? 0;
}

/**
 * Changes when another connection commits anything: a category lock, a
 * channel edit or a manual guide binding. The scan holds channel bindings
 * and lock results, so it must not outlive any of them. This worker only
 * reads, so its own work never moves the counter.
 */
function catalogRevision(sqlite: BetterSqlite3.Database): unknown {
    const schemas = sqlite.pragma('database_list') as { name: string }[];
    if (schemas.some((row) => row.name === 'catalog')) {
        return sqlite.pragma('catalog.data_version', { simple: true });
    }
    return undefined;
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
    const key = JSON.stringify([
        request.fromMs,
        request.toMs,
        catalog,
        guideRevision(sqlite),
        sqlite.pragma('data_version', { simple: true }),
        catalogRevision(sqlite),
    ]);
    if (
        !request.refresh &&
        scanCache?.sqlite === sqlite &&
        scanCache.key === key &&
        nowMs - scanCache.at < SCAN_CACHE_MS
    ) {
        return scanCache.data;
    }
    const data = sportsGuideData(
        sqlite,
        { from: new Date(request.fromMs), to: new Date(request.toMs) },
        catalog
    );
    scanCache = { sqlite, key, at: nowMs, data };
    return data;
}

/** The sports guide for a request the main process already sanitised. */
export function findSportsGuide(
    sqlite: BetterSqlite3.Database,
    request: SportsGuideWorkerRequest,
    nowMs = Date.now()
): SportsGuideResponse {
    return buildSportsGuide(scanData(sqlite, request, nowMs), request);
}
