import type BetterSqlite3 from 'better-sqlite3';
import {
    M3uSearchIndexBuilder,
    type M3uSearchIndexStep,
} from '../database/operations/m3u-search-index-build.operations';
import { isM3uSearchIndexEnabled } from '../database/operations/m3u-search-index-signal';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('DB Worker');

/**
 * Runs the M3U search index build in the database worker. A signal (a
 * playlist document was written, or a search met a playlist without an
 * index) starts a pass once the worker has been without a new signal for
 * `delayMs`, so an import or a refresh of several playlists is indexed
 * after it, not between its writes. The pass takes one short step at a
 * time and lets the worker answer its requests in between; search reads
 * unindexed playlists from their documents meanwhile.
 */
const M3U_SEARCH_INDEX_BUILD_DELAY_MS = 2_000;

export interface M3uSearchIndexBuildDeps {
    readonly getSqlite: () => Promise<BetterSqlite3.Database>;
    readonly step?: (sqlite: BetterSqlite3.Database) => M3uSearchIndexStep;
    readonly delayMs?: number;
    readonly setTimer?: (callback: () => void, ms: number) => unknown;
    readonly clearTimer?: (timer: unknown) => void;
    readonly yieldToRequests?: () => Promise<void>;
    readonly enabled?: () => boolean;
    readonly log?: (message: string) => void;
}

export interface M3uSearchIndexBuildScheduler {
    /** Requests a pass; restarts the delay if one is already waiting. */
    schedule(): void;
    /** Resolves when no pass is waiting or running (for tests). */
    idle(): Promise<void>;
}

export function createM3uSearchIndexBuildScheduler(
    deps: M3uSearchIndexBuildDeps
): M3uSearchIndexBuildScheduler {
    const builder = new M3uSearchIndexBuilder();
    const step = deps.step ?? ((sqlite) => builder.step(sqlite));
    const setTimer =
        deps.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
    const clearTimer =
        deps.clearTimer ?? ((timer) => clearTimeout(timer as NodeJS.Timeout));
    const yieldToRequests =
        deps.yieldToRequests ??
        (() => new Promise<void>((resolve) => setImmediate(resolve)));
    const enabled = deps.enabled ?? isM3uSearchIndexEnabled;
    const log = deps.log ?? ((message) => logger.warn(message));
    const delayMs = deps.delayMs ?? M3U_SEARCH_INDEX_BUILD_DELAY_MS;

    let timer: unknown = null;
    let running: Promise<void> | null = null;
    let again = false;
    const waiters: Array<() => void> = [];

    const settle = (): void => {
        if (timer === null && running === null) {
            for (const resolve of waiters.splice(0)) {
                resolve();
            }
        }
    };

    const pass = async (): Promise<void> => {
        try {
            const sqlite = await deps.getSqlite();
            while (step(sqlite) === 'pending') {
                await yieldToRequests();
            }
        } catch (error) {
            // The message only: better-sqlite3 names no path or bound value.
            // The index stays partial and search keeps reading documents;
            // the next signal tries again.
            log(
                `[DB Worker] M3U search index build stopped: ${
                    error instanceof Error ? error.message : String(error)
                }`
            );
        }
    };

    const start = (): void => {
        timer = null;
        again = false;
        running = pass().finally(() => {
            running = null;
            if (again) {
                arm();
            }
            settle();
        });
    };

    const arm = (): void => {
        if (timer !== null) {
            clearTimer(timer);
        }
        timer = setTimer(start, delayMs);
    };

    return {
        schedule() {
            if (!enabled()) {
                return;
            }
            if (running !== null) {
                again = true;
                return;
            }
            arm();
        },
        idle() {
            return new Promise<void>((resolve) => {
                waiters.push(resolve);
                settle();
            });
        },
    };
}
