import type {
    ElectronBridgeCurrentProgramsOptions,
    EpgProgram,
} from '@iptvnator/shared/interfaces';
import { getDatabase } from '../database/connection';
import type { EpgCurrentProgramsRequest } from '../database/operations/epg-current-programs.operations';
import { epgReadWorkerClient } from '../services/epg-read-worker-client';
import { epgLogger } from '../util/epg-logger';
import { epgQueryService } from './epg-query.main';

/**
 * Kill switch: `1` reads "now playing" on the main-process connection again,
 * as releases up to 0.25 did. Remove after 0.27.
 */
export const EPG_READ_WORKER_DISABLE_ENV = 'IPTVNATOR_DISABLE_EPG_READ_WORKER';

/**
 * "Now playing" for already resolved channel ids, read off the main thread.
 * A worker that cannot answer (shut down for quit, failed to start) falls
 * back to the main-process connection, so the list still fills.
 */
export async function readCurrentProgramsBatch(
    channelIds: string[],
    options?: ElectronBridgeCurrentProgramsOptions
): Promise<Record<string, EpgProgram | null>> {
    if (
        channelIds.length === 0 ||
        process.env[EPG_READ_WORKER_DISABLE_ENV]?.trim() === '1'
    ) {
        return epgQueryService.getCurrentProgramsBatch(channelIds, options);
    }
    try {
        // The migrated connection's file, as the programme search uses.
        const { $client } = await getDatabase();
        const payload: EpgCurrentProgramsRequest = { channelIds, options };
        return await epgReadWorkerClient.request<
            Record<string, EpgProgram | null>
        >('DB_GET_CURRENT_EPG_PROGRAMS', payload, {
            epgDatabasePath: $client.name,
        });
    } catch (error) {
        epgLogger.error(
            '[EPG Events]',
            'Read worker failed; reading current programmes on main:',
            error
        );
        return epgQueryService.getCurrentProgramsBatch(channelIds, options);
    }
}
