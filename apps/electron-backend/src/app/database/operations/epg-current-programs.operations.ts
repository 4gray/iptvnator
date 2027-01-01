import type {
    ElectronBridgeCurrentProgramsOptions,
    EpgProgram,
} from '@iptvnator/shared/interfaces';
import { EpgQueryService } from '../../events/epg-query.service';
import type { AppDatabase } from '../database.types';

export interface EpgCurrentProgramsRequest {
    /** Already resolved through the manual channel mappings by the caller. */
    channelIds: string[];
    options?: ElectronBridgeCurrentProgramsOptions;
}

/**
 * "Now playing" for a channel list, on the read-only worker connection.
 * An M3U list asks for every channel at once and again at each programme
 * boundary; on the main-process connection that read froze the window for
 * as long as it ran (about 340 ms for 10,000 channels).
 * A failed query rejects, so main repeats the read on its own connection.
 */
export function getCurrentEpgPrograms(
    db: AppDatabase,
    { channelIds, options }: EpgCurrentProgramsRequest
): Promise<Record<string, EpgProgram | null>> {
    return new EpgQueryService('[EPG Read Worker]', undefined, async () => db)
        .getCurrentProgramsBatch(channelIds, options, 'throw');
}
