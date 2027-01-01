import {
    EpgGuideQueries,
    type ChannelResolver,
} from '@iptvnator/shared/epg-store/queries';
import { getGuideDatabase } from '../database/epg-reader';
import { epgLogger } from '../util/epg-logger';
import { epgQueryService } from './epg-query.main';

export {
    EPG_GUIDE_MAX_CHANNELS_PER_REQUEST,
    EPG_GUIDE_MAX_COVERAGE_KEYS_PER_REQUEST,
    guideWindowCondition,
    normalizeGuideWindow,
} from '@iptvnator/shared/epg-store/queries';

export class EpgGuideQueryService extends EpgGuideQueries {
    constructor(
        resolver: ChannelResolver = epgQueryService,
        loggerLabel = '[EPG Guide]'
    ) {
        super(getGuideDatabase, resolver, epgLogger, loggerLabel);
    }
}

export const epgGuideQueryService = new EpgGuideQueryService();
