import { readAcrossGuideMove } from '../database/epg-read-consistency';
import { getGuideDatabase } from '../database/epg-reader';
import { EpgQueryService } from './epg-query.service';

/** The main-process instance, reading through the migrated connection. */
export const epgQueryService = new EpgQueryService(
    '[EPG Events]',
    undefined,
    getGuideDatabase
);

export function readGuide<T>(
    read: () => Promise<T>,
    rejectOnError = false
): Promise<T> {
    return readAcrossGuideMove(getGuideDatabase, read, rejectOnError);
}
