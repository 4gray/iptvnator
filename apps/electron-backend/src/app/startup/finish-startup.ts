import { dialog } from 'electron';
import {
    hasPendingContentTitleFtsBuild,
    initDatabase,
    reconcilePlaylistPayloadTable,
} from '../database/connection';
import { databaseWorkerClient } from '../services/database-worker-client';
import { dvrSchedulerService } from '../services/dvr-scheduler.service';
import {
    resetStaleDownloads,
    scheduleDownloadArtworkReconcile,
} from '../events/database/downloads.events';
import { reconcileStaleRecordings } from '../events/database/recording-recovery';
import { traceStartupPhase } from '../services/debug-trace';
import {
    openDatabaseAtStartup,
    reportDatabaseStartupFailure,
} from './database-startup';

/**
 * Database initialization and recovery, after the first renderer load is
 * underway so Linux Electron E2E can observe a BrowserWindow even when
 * SQLite startup or download recovery is slow. IPC handlers call
 * getDatabase() lazily and share the same initialization promise. Never
 * rejects: a database that cannot be opened is retried, then reported to
 * the user (see database-startup.ts for when the recovery passes run).
 */
export async function finishStartupAfterFirstLoad(): Promise<void> {
    await openDatabaseAtStartup({
        // After the schema migrations: M3U documents leave the playlists
        // row (never throws; readers accept either location meanwhile).
        initDatabase: async () => {
            const database = await initDatabase();
            reconcilePlaylistPayloadTable(database.$client);
            traceStartupPhase('playlist-payload-table:done');
        },
        recoveryPasses: [
            async () => {
                await resetStaleDownloads();
                traceStartupPhase('reset-stale-downloads:done');
                // Not awaited: offline artwork fetches must not hold startup.
                scheduleDownloadArtworkReconcile();
            },
            async () => {
                await reconcileStaleRecordings();
                dvrSchedulerService.start();
                traceStartupPhase('reconcile-stale-recordings:done');
            },
            // Off the main thread: a large catalog's title index rebuild
            // (see libs/shared/database/README.md).
            async () => {
                if (!hasPendingContentTitleFtsBuild()) return;
                await databaseWorkerClient.startContentTitleFtsBuild();
                traceStartupPhase('content-title-fts-build:requested');
            },
        ],
        reportFailure: (error) =>
            reportDatabaseStartupFailure(error, (options) =>
                dialog.showMessageBox(options)
            ),
        trace: (phase) => traceStartupPhase(phase),
    });
}
