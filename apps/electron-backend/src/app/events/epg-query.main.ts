import { getDatabase } from '../database/connection';
import { EpgQueryService } from './epg-query.service';

/** The main-process instance, reading through the migrated connection. */
export const epgQueryService = new EpgQueryService(
    '[EPG Events]',
    undefined,
    getDatabase
);
