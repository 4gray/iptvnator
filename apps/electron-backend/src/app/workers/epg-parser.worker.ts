import { epgLogger } from '../util/epg-logger';
import { setProxyModeProvider } from '../util/validated-proxy';
import type BetterSqlite3 from 'better-sqlite3';
import {
    ELECTRON_BRIDGE_SECURITY_ERROR_CODES,
    ElectronBridgeSecurityErrorCode,
    ElectronBridgeTrustOptions,
    RequestProxyMode,
    ResolvedProxy,
} from '@iptvnator/shared/interfaces';
import { parentPort, workerData } from 'worker_threads';
import type { Readable } from 'node:stream';
import {
    EpgDatabase,
    EpgDatabaseClearOperation,
    EpgDatabaseSourceClearOperation,
} from './epg-database';
import { openEpgSourceStream } from './epg-source-stream';
import { applyElectronNetworkDefaults } from '../util/network-defaults';
import { StreamingEpgParser } from '@iptvnator/shared/epg-parser';
import {
    EPG_CANCEL_SIGNAL_STATES,
    EpgImportCancelledError,
    getEpgCancelSignalView,
} from './epg-cancel-signal';
import { UnsafeUrlError } from '../events/url-safety';
import {
    getHostnameFromErrorUrl,
    getHostnameFromUrl,
    isInvalidTlsCertificateError,
} from '../util/security-errors';
import {
    getNativeModuleSearchPaths,
    getWorkerDataNativeModuleSearchPaths,
    loadNativeModuleFromSearchPaths,
    registerNativeModuleSearchPaths,
} from './worker-runtime-paths';

const nativeModuleSearchPaths = [
    ...getWorkerDataNativeModuleSearchPaths(workerData),
    ...getNativeModuleSearchPaths({
        resourcesPath: (process as NodeJS.Process & { resourcesPath?: string })
            .resourcesPath,
    }),
];

registerNativeModuleSearchPaths(nativeModuleSearchPaths);

function loadBetterSqlite3(): typeof BetterSqlite3 {
    return loadNativeModuleFromSearchPaths({
        moduleName: 'better-sqlite3',
        loggerLabel: '[EPG Worker]',
        searchPaths: nativeModuleSearchPaths,
        fallbackRequire: () =>
            require('better-sqlite3') as typeof BetterSqlite3,
    });
}

const Database = loadBetterSqlite3();

/**
 * Streaming EPG Parser Worker
 * Uses SAX parsing to process XML incrementally without loading entire file into memory.
 * Supports both regular and gzipped EPG files.
 * Performs database operations directly to avoid blocking the main thread.
 */

interface WorkerMessage {
    type: 'FETCH_EPG' | 'FORCE_FETCH' | 'CLEAR_EPG' | 'CLEAR_EPG_SOURCE';
    url?: string;
    sourceUrl?: string;
    deferPublication?: boolean;
    options?: ElectronBridgeTrustOptions;
}

interface WorkerResponse {
    type:
        | 'EPG_COMPLETE'
        | 'EPG_CANCELLED'
        | 'EPG_ERROR'
        | 'EPG_PROGRESS'
        | 'EPG_COMMIT_START'
        | 'EPG_COMMIT_PROGRESS'
        | 'CLEAR_COMPLETE'
        | 'READY';
    error?: string;
    errorCode?: ElectronBridgeSecurityErrorCode;
    errorHost?: string;
    url?: string;
    canPrepareNext?: boolean;
    committedPrograms?: number;
    stats?: {
        totalChannels: number;
        totalPrograms: number;
    };
}

// Worker threads keep their own Node networking defaults; see the helper.
applyElectronNetworkDefaults();

// Like the playlist worker, the EPG worker cannot read the proxy store, so the
// mode is handed over at spawn alongside the resolved proxy. Without it `off`
// mode with no manual proxy would fall through to the environment proxy here
// instead of being forced direct (issue #153, point 6).
setProxyModeProvider(
    () =>
        (workerData as { proxyMode?: RequestProxyMode })?.proxyMode ?? 'system'
);

const loggerLabel = '[EPG Worker]';

// Batch size for database inserts
const CHANNEL_BATCH_SIZE = 100;
const PROGRAM_BATCH_SIZE = 1000;

function canPrepareNext(programmes: number): boolean {
    return (
        programmes >= 100_000 &&
        process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] !== '1'
    );
}

// Both a conditional request and its unconditional retry use one permit.
function writerPermission(): () => Promise<void> {
    let permission: Promise<void> | undefined;
    return () => {
        if (!permission) {
            permission = new Promise<void>((resolve, reject) => {
                if (!parentPort) throw new Error('Missing EPG parent port');
                parentPort.once(
                    'message',
                    (reply: { type?: string } | null) => {
                        if (reply?.type === 'EPG_WRITER_READY') resolve();
                        else
                            reject(new Error('Expected EPG writer permission'));
                    }
                );
                parentPort.postMessage({ type: 'EPG_WAIT_FOR_WRITER' });
            });
        }
        return permission;
    };
}

/**
 * Fetches and parses EPG data from URL using streaming
 * Inserts directly into SQLite to avoid blocking main thread
 */
async function fetchAndParseEpgStreaming(
    url: string,
    options: ElectronBridgeTrustOptions = {},
    deferPublication = false
): Promise<void> {
    epgLogger.log(loggerLabel, 'Fetching EPG source');

    // Create database connection in worker
    const epgDb = new EpgDatabase(Database, true, () =>
        parentPort?.postMessage({ type: 'EPG_MIGRATION_PROGRESS' })
    );
    parentPort?.postMessage({ type: 'EPG_DATABASE_READY' });

    let decodedStream: Readable | undefined;
    let stats: ReturnType<StreamingEpgParser['finish']>;
    let cancelled = false;
    const cancelView = getEpgCancelSignalView(workerData);
    const isCancelRequested = () =>
        cancelView
            ? Atomics.load(cancelView, 0) ===
              EPG_CANCEL_SIGNAL_STATES.CancelRequested
            : false;
    const tryEnterCommit = () =>
        cancelView
            ? Atomics.compareExchange(
                  cancelView,
                  0,
                  EPG_CANCEL_SIGNAL_STATES.Running,
                  EPG_CANCEL_SIGNAL_STATES.Committing
              ) === EPG_CANCEL_SIGNAL_STATES.Running
            : true;

    const waitForWriter = deferPublication ? writerPermission() : undefined;
    const refresh = async () => {
        const validation = epgDb.revalidation(url);
        decodedStream = await openEpgSourceStream(
            url,
            options,
            validation,
            (workerData as { manualProxy?: ResolvedProxy })?.manualProxy,
            waitForWriter
        );
        if (!decodedStream) {
            if (!validation) throw new Error('Missing EPG response');
            if (isCancelRequested()) throw new EpgImportCancelledError();
            return validation.confirm(tryEnterCommit);
        }
        const staged = epgDb.createImport(url, validation);

        const parser = new StreamingEpgParser(
            (channels) => staged.insertChannels(channels),
            (programs) => staged.insertPrograms(programs),
            (totalChannels, totalPrograms) => {
                // Send progress to main thread (lightweight)
                const response: WorkerResponse = {
                    type: 'EPG_PROGRESS',
                    stats: { totalChannels, totalPrograms },
                };
                parentPort?.postMessage(response);
            },
            CHANNEL_BATCH_SIZE,
            PROGRAM_BATCH_SIZE
        );

        // Decode after decompression, retaining partial UTF-8 sequences
        // between chunks and flushing the decoder before the end event.
        const dataStream = decodedStream.setEncoding('utf8');
        const parsed = await new Promise<
            ReturnType<StreamingEpgParser['finish']>
        >((resolve, reject) => {
            dataStream.on('data', (chunk: string) => {
                try {
                    parser.write(chunk);
                } catch (err) {
                    epgLogger.error(loggerLabel, 'Parse error:', err);
                    reject(err);
                    dataStream.destroy();
                }
            });

            dataStream.on('end', () => {
                try {
                    resolve(parser.finish());
                } catch (err) {
                    reject(err);
                }
            });

            dataStream.on('error', (err) => {
                epgLogger.error(loggerLabel, 'Stream error:', err);
                reject(err);
            });
        });
        if (parsed.totalChannels === 0) {
            throw new Error(
                'EPG parse produced 0 channels — feed may be unreachable or unsupported'
            );
        }
        if (waitForWriter) await waitForWriter();
        if (isCancelRequested()) {
            throw new EpgImportCancelledError();
        }
        // Publish all batches, source metadata and freshness together. A SQL
        // failure rolls back the replacement; parsing never changes live rows.
        // Emit EPG_COMMIT_START immediately so the UI transitions from parsing
        // to saving before SQLite deletes stale rows, then emit commit
        // heartbeats every 10k rows so both the watchdog and progress bar move.
        const savingStats = {
            ...parsed,
            totalPrograms: staged.countProgrammes(),
        };
        const commitStartResponse: WorkerResponse = {
            type: 'EPG_COMMIT_START',
            stats: savingStats,
        };
        // Validation exists only for HTTP sources on the isolated guide.
        if (validation && canPrepareNext(savingStats.totalPrograms))
            commitStartResponse.canPrepareNext = true;
        parentPort?.postMessage(commitStartResponse);
        staged.commit(
            (committedPrograms) => {
                const response: WorkerResponse = {
                    type: 'EPG_COMMIT_PROGRESS',
                    committedPrograms,
                    stats: savingStats,
                };
                parentPort?.postMessage(response);
            },
            {
                shouldAbort: isCancelRequested,
                onBeforeCommit: () => {
                    validation?.save(savingStats);
                    return tryEnterCommit();
                },
            }
        );
        return savingStats;
    };

    try {
        stats = await refresh();
    } catch (error) {
        if (error instanceof EpgImportCancelledError) {
            cancelled = true;
        } else {
            throw toEpgFetchError(error, url);
        }
    } finally {
        decodedStream?.destroy();
        epgDb.close();
    }
    if (cancelled) {
        const cancelledResponse: WorkerResponse = {
            type: 'EPG_CANCELLED',
            url,
        };
        parentPort?.postMessage(cancelledResponse);
        return;
    }
    epgLogger.log(
        loggerLabel,
        `Import complete: ${stats.totalChannels} channels, ${stats.totalPrograms} programs`
    );
    const response: WorkerResponse = { type: 'EPG_COMPLETE', url, stats };
    parentPort?.postMessage(response);
}

function toEpgFetchError(
    error: unknown,
    url: string
): Error & {
    code?: ElectronBridgeSecurityErrorCode;
    host?: string;
} {
    if (
        error instanceof UnsafeUrlError &&
        /private|local network/i.test(error.message)
    ) {
        return Object.assign(
            new Error('EPG source points to private network and was blocked.'),
            {
                code: ELECTRON_BRIDGE_SECURITY_ERROR_CODES.EpgPrivateNetworkBlocked,
                host: getHostnameFromUrl(url),
            }
        );
    }

    if (isInvalidTlsCertificateError(error)) {
        return Object.assign(
            new Error('Certificate for this source host is invalid.'),
            {
                code: ELECTRON_BRIDGE_SECURITY_ERROR_CODES.InvalidTlsCertificate,
                host: getHostnameFromErrorUrl(error, url),
            }
        );
    }

    return error instanceof Error ? error : new Error(String(error));
}

/**
 * Clears all EPG data from the database
 * Runs in worker thread to avoid blocking main thread
 */
function clearAllEpgData(): void {
    const clearOperation = new EpgDatabaseClearOperation(Database, true);

    try {
        epgLogger.log(loggerLabel, 'Clearing all EPG data...');

        clearOperation.run();

        epgLogger.log(loggerLabel, 'All EPG data cleared');

        const response: WorkerResponse = { type: 'CLEAR_COMPLETE' };
        parentPort?.postMessage(response);
    } catch (error) {
        epgLogger.error(loggerLabel, 'Error clearing EPG data:', error);
        const errorResponse: WorkerResponse = {
            type: 'EPG_ERROR',
            error: error instanceof Error ? error.message : String(error),
        };
        parentPort?.postMessage(errorResponse);
    } finally {
        clearOperation.close();
    }
}

function clearEpgDataForSource(sourceUrl: string): void {
    const clearOperation = new EpgDatabaseSourceClearOperation(Database, true);

    try {
        epgLogger.log(loggerLabel, 'Clearing EPG data for source...');

        clearOperation.run(sourceUrl);

        epgLogger.log(loggerLabel, 'EPG data cleared for source');

        const response: WorkerResponse = { type: 'CLEAR_COMPLETE' };
        parentPort?.postMessage(response);
    } catch (error) {
        epgLogger.error(loggerLabel, 'Error clearing EPG source data:', error);
        const errorResponse: WorkerResponse = {
            type: 'EPG_ERROR',
            error: error instanceof Error ? error.message : String(error),
        };
        parentPort?.postMessage(errorResponse);
    } finally {
        clearOperation.close();
    }
}

/**
 * Worker message handler
 */
if (parentPort) {
    parentPort.on('message', async (message: WorkerMessage) => {
        try {
            if (
                message.type === 'FETCH_EPG' ||
                message.type === 'FORCE_FETCH'
            ) {
                await fetchAndParseEpgStreaming(
                    message.url!,
                    message.options,
                    message.deferPublication
                );
            } else if (message.type === 'CLEAR_EPG') {
                clearAllEpgData();
            } else if (message.type === 'CLEAR_EPG_SOURCE') {
                clearEpgDataForSource(message.sourceUrl ?? '');
            }
        } catch (error) {
            epgLogger.error(loggerLabel, 'Worker error:', error);
            const typedError = error as {
                code?: ElectronBridgeSecurityErrorCode;
                host?: string;
            };
            const errorResponse: WorkerResponse = {
                type: 'EPG_ERROR',
                error: error instanceof Error ? error.message : String(error),
                errorCode: typedError.code,
                errorHost: typedError.host,
                url: message.url,
            };
            parentPort?.postMessage(errorResponse);
        }
    });

    // Notify parent that worker is ready
    parentPort.postMessage({ type: 'READY' });
} else {
    epgLogger.error(loggerLabel, 'parentPort is not available!');
}
