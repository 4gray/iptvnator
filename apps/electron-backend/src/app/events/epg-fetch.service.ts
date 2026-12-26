import { guideDatabase } from '../database/epg-reader';
import { epgLogger } from '../util/epg-logger';
import { epgSourceGeneration, requestEpgSource } from './epg-source-generation';
import { and, eq, isNotNull } from 'drizzle-orm';
import { ElectronBridgeTrustOptions } from '@iptvnator/shared/interfaces';
import { getDatabase } from '../database/connection';
import * as schema from '../database/schema';
import { epgSearchWorkerClient } from '../services/database-worker-client';
import { epgWorkerService } from './epg-worker.service';

/**
 * EPG freshness checks and multi-URL fetch orchestration.
 * Worker lifecycle itself lives in `epg-worker.service.ts`; this module only
 * decides *which* URLs are worth handing to it, and in what order.
 */

const loggerLabel = '[EPG Events]';

/** Age after which stored EPG data is refetched. */
const EPG_FRESHNESS_MAX_AGE_HOURS = 12;

export interface EpgFreshnessResult {
    staleUrls: string[];
    freshUrls: string[];
    oldestProgrammeStartByUrl: Record<string, string | null>;
}

async function readOldestProgrammeStarts(
    databasePath: string,
    sourceUrls: string[]
): Promise<Record<string, string | null>> {
    const urls = sourceUrls.filter((url) => url?.trim());
    const empty = Object.fromEntries(urls.map((url) => [url, null]));
    if (urls.length === 0) return empty;
    try {
        return await epgSearchWorkerClient.request<Record<string, string | null>>(
            'DB_GET_OLDEST_EPG_PROGRAM_STARTS',
            { sourceUrls: urls },
            { epgDatabasePath: databasePath }
        );
    } catch (error) {
        epgLogger.error(
            loggerLabel,
            'Oldest EPG programme read worker failed:',
            error
        );
        return empty;
    }
}

export interface EpgFetchResult {
    success: boolean;
    message?: string;
    skipped?: string[];
    cancelled?: boolean;
}

/**
 * Check which EPG URLs have fresh data vs stale/missing data
 * @param urls - EPG source URLs to check
 * @param maxAgeHours - Maximum age in hours before data is considered stale
 * @param includeOldestProgrammeStart - Scan retained programmes for settings details
 */
export async function checkEpgFreshness(
    urls: string[],
    maxAgeHours: number,
    includeOldestProgrammeStart = false
): Promise<EpgFreshnessResult> {
    const staleUrls: string[] = [];
    const freshUrls: string[] = [];
    const oldestProgrammeStartByUrl: Record<string, string | null> = {};
    const cutoffTime = new Date(
        Date.now() - maxAgeHours * 60 * 60 * 1000
    ).toISOString();

    try {
        const db = await getDatabase();
        const oldestProgrammeStartsPromise = includeOldestProgrammeStart
            ? readOldestProgrammeStarts(db.$client.name, urls)
            : null;

        for (const url of urls) {
            const generation = epgSourceGeneration(url);
            if (!url?.trim()) continue;

            const result = await guideDatabase(db)
                .select({ updatedAt: schema.epgChannelSources.updatedAt })
                .from(schema.epgChannelSources)
                .where(
                    and(
                        eq(schema.epgChannelSources.sourceUrl, url),
                        isNotNull(schema.epgChannelSources.updatedAt)
                    )
                )
                .limit(1);

            const isFresh =
                result.length > 0 &&
                result[0].updatedAt &&
                result[0].updatedAt >= cutoffTime;

            if (generation !== epgSourceGeneration(url)) continue;
            if (isFresh) {
                freshUrls.push(url);
                epgWorkerService.markFetchedUrl(url);
            } else {
                staleUrls.push(url);
            }
        }

        if (oldestProgrammeStartsPromise) {
            Object.assign(
                oldestProgrammeStartByUrl,
                await oldestProgrammeStartsPromise
            );
        }
    } catch (error) {
        epgLogger.error(loggerLabel, 'Error checking EPG freshness:', error);
        return {
            staleUrls: urls,
            freshUrls: [],
            oldestProgrammeStartByUrl: {},
        };
    }

    if (freshUrls.length > 0) {
        epgLogger.log(
            loggerLabel,
            `EPG fresh (skipping): ${freshUrls.length} source(s)`
        );
    }
    if (staleUrls.length > 0) {
        epgLogger.log(
            loggerLabel,
            `EPG stale (will fetch): ${staleUrls.length} source(s)`
        );
    }

    return { staleUrls, freshUrls, oldestProgrammeStartByUrl };
}

/**
 * Handle EPG fetch from URLs
 * Automatically skips URLs with fresh data (less than 12 hours old)
 * The worker queue serializes publication across batches.
 */
export async function handleFetchEpg(
    urls: string[],
    options: ElectronBridgeTrustOptions = {},
    force = false
): Promise<EpgFetchResult> {
    const validUrls = urls
        .filter((url) => url?.trim())
        .map((url) => url.trim());
    const generations = new Map(
        validUrls.map((url) => [url, requestEpgSource(url)])
    );

    if (validUrls.length === 0) {
        return { success: false, message: 'No valid URLs provided' };
    }

    const clear = epgWorkerService.waitForGlobalClear();
    if (clear) await clear;
    const currentUrls = validUrls.filter(
        (url) => generations.get(url) === epgSourceGeneration(url)
    );
    if (currentUrls.length === 0) {
        return { success: false, cancelled: true, skipped: [] };
    }

    const { staleUrls, freshUrls } = force
        ? { staleUrls: currentUrls, freshUrls: [] }
        : await checkEpgFreshness(currentUrls, EPG_FRESHNESS_MAX_AGE_HOURS);

    if (staleUrls.length === 0) {
        if (freshUrls.length === 0) {
            return { success: false, cancelled: true, skipped: [] };
        }
        return {
            success: true,
            message: 'All EPG data is fresh',
            skipped: freshUrls,
        };
    }

    // Exclude URLs already processed this session — otherwise the loop sends
    // a 'queued' status, then fetchEpgFromUrl silently skips the URL and no
    // completion update ever arrives, leaving the UI stuck at "queued".
    const sessionCachedUrls: string[] = [];
    const urlsToFetch: string[] = [];
    for (const url of staleUrls) {
        if (generations.get(url) !== epgSourceGeneration(url)) continue;
        if (!force && epgWorkerService.hasFetchedUrl(url)) {
            sessionCachedUrls.push(url);
        } else {
            urlsToFetch.push(url);
        }
    }

    if (urlsToFetch.length === 0) {
        if (freshUrls.length === 0 && sessionCachedUrls.length === 0) {
            return { success: false, cancelled: true, skipped: [] };
        }
        epgLogger.log(
            loggerLabel,
            `All ${staleUrls.length} stale URL(s) already fetched this session; skipping`
        );
        return { success: true, skipped: freshUrls };
    }

    const { errors, cancelledCount } = await fetchQueuedSources(
        urlsToFetch,
        generations,
        options,
        force
    );

    const hasRetainedSessionCache = sessionCachedUrls.some(
        (url) => generations.get(url) === epgSourceGeneration(url)
    );
    if (errors.length > 0) {
        return {
            success:
                freshUrls.length > 0 ||
                hasRetainedSessionCache ||
                errors.length + cancelledCount < urlsToFetch.length,
            message: errors.join('; '),
            skipped: freshUrls,
        };
    }

    if (
        cancelledCount > 0 &&
        cancelledCount === urlsToFetch.length &&
        freshUrls.length === 0 &&
        !hasRetainedSessionCache
    ) {
        return {
            success: false,
            cancelled: true,
            skipped: freshUrls,
        };
    }

    return { success: true, skipped: freshUrls };
}

async function fetchQueuedSources(
    urlsToFetch: string[],
    generations: Map<string, number>,
    options: ElectronBridgeTrustOptions,
    force: boolean
) {
    const sharedInFlight = new Map<
        string,
        ReturnType<typeof epgWorkerService.getSharedInFlight>
    >();
    const queuedImportIds = new Map<string, number>();
    let queuePosition = 0;
    urlsToFetch.forEach((url) => {
        const generation = generations.get(url) ?? epgSourceGeneration(url);
        const shared = epgWorkerService.getSharedInFlight(url, generation);
        if (shared) {
            // Attach a no-op rejection handler until the loop awaits this
            // shared attempt, so a failure while an earlier URL runs cannot
            // become an unhandled rejection.
            void shared.catch(() => undefined);
            sharedInFlight.set(url, shared);
            epgWorkerService.replayInFlightProgress(url, generation);
            return;
        }
        queuePosition += 1;
        const importId = epgWorkerService.registerQueuedImport(url, generation);
        queuedImportIds.set(url, importId);
        epgWorkerService.sendProgressToRenderer(
            url,
            'queued',
            undefined,
            undefined,
            queuePosition,
            undefined,
            undefined,
            generation,
            { importId }
        );
    });

    const fetchOne = async (url: string) => {
        const importId = queuedImportIds.get(url);
        try {
            if (generations.get(url) !== epgSourceGeneration(url)) {
                if (importId !== undefined) {
                    epgWorkerService.sendProgressToRenderer(
                        url,
                        'cancelled',
                        undefined,
                        undefined,
                        undefined,
                        undefined,
                        undefined,
                        generations.get(url),
                        { importId }
                    );
                }
                return 'cancelled';
            }
            const shared = sharedInFlight.get(url);
            if (shared) return await shared;
            await epgWorkerService.fetchEpgFromUrl(url, options, force);
            return epgWorkerService.getLastFetchOutcome(url);
        } catch (error) {
            epgLogger.error(loggerLabel, 'Error fetching EPG source:', error);
            return {
                error: error instanceof Error ? error.message : String(error),
            };
        } finally {
            epgWorkerService.clearQueuedImport(url, importId);
        }
    };

    const attempts: ReturnType<typeof fetchOne>[] = [];
    for (const [index, url] of urlsToFetch.entries()) {
        // A failed preparation can settle while an earlier writer is still
        // active. Keep native permission prompts behind the entire batch so far.
        if (index > 1 && !/^https?:/i.test(url)) await Promise.all(attempts);
        const current = fetchOne(url);
        attempts.push(current);
        // Keep local permission prompts and shared attempts in batch order.
        // No worker (e.g. waiting for a clear) means no early admission.
        const following = urlsToFetch[index + 1];
        const ready =
            following &&
            following !== url &&
            /^https?:/i.test(following) &&
            !sharedInFlight.has(url) &&
            !sharedInFlight.has(following)
                ? epgWorkerService.preparationWindow(url)
                : undefined;
        if (ready) await Promise.race([current, ready]);
        else await current;
    }

    const errors: string[] = [];
    let cancelledCount = 0;
    for (const outcome of await Promise.all(attempts)) {
        if (outcome === 'cancelled') cancelledCount += 1;
        if (typeof outcome === 'object') errors.push(outcome.error);
    }

    return { errors, cancelledCount };
}
