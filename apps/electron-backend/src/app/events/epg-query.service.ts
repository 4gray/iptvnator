import { eq, sql } from 'drizzle-orm';
import {
    EpgQueries,
    type EpgDatabase,
} from '@iptvnator/shared/epg-store/queries';
import * as schema from '../database/schema';
import { epgLogger } from '../util/epg-logger';

export {
    CHANNEL_SCHEDULE_LIMIT,
    CHANNEL_SCHEDULE_PAST_SLOTS,
} from '@iptvnator/shared/epg-store/queries';

/** Both desktop connections are injected to keep the reader worker native-module safe. */
export class EpgQueryService extends EpgQueries {
    constructor(
        loggerLabel = '[EPG Events]',
        nowMs: () => number = () => Date.now(),
        getDb: () => Promise<EpgDatabase> = () =>
            Promise.reject(new Error('EPG query service has no database'))
    ) {
        super({
            getDb,
            nowMs,
            logger: epgLogger,
            loggerLabel,
            resolveMapping: getMapping,
        });
    }
}

async function getMapping(
    db: EpgDatabase,
    channelKey: string
): Promise<string | null> {
    try {
        // Direct lookup by channel key.
        const rows = await db
            .select({
                epgChannelId: schema.epgChannelMappings.epgChannelId,
            })
            .from(schema.epgChannelMappings)
            .where(eq(schema.epgChannelMappings.channelKey, channelKey))
            .limit(1);
        if (rows.length > 0) {
            return rows[0].epgChannelId;
        }

        // Fallback: the key may be an Xtream provider epg_channel_id
        // while the mapping was saved under the playlist-scoped Xtream
        // key. Resolve the owning streams (joined through categories for
        // the playlist ID) and look up their mapping keys in a single
        // join, so a mapping saved under any matching stream is found —
        // an earlier "check the first few" cap could silently miss a
        // mapping saved under a later stream sharing this epg_channel_id.
        //
        // The join key is built in SQL to mirror
        // buildXtreamEpgMappingKey(playlistId, xtreamId) →
        // `xtream:{playlistId}:{xtreamId}`; keep the two in sync.
        //
        // This layer only receives the provider epg_channel_id, not the
        // caller's playlist, so when the same id exists in several
        // playlists it cannot scope to the caller's own mapping — the
        // renderer resolves the playlist-scoped key directly and this is
        // a best-effort fallback. Order deterministically so the chosen
        // mapping is at least stable rather than storage-order dependent.
        const mapped = await db
            .select({
                epgChannelId: schema.epgChannelMappings.epgChannelId,
            })
            .from(schema.content)
            .innerJoin(
                schema.categories,
                eq(schema.content.categoryId, schema.categories.id)
            )
            .innerJoin(
                schema.epgChannelMappings,
                eq(
                    schema.epgChannelMappings.channelKey,
                    sql`'xtream:' || ${schema.categories.playlistId} || ':' || ${schema.content.xtreamId}`
                )
            )
            .where(eq(schema.content.epgChannelId, channelKey))
            .orderBy(schema.categories.playlistId, schema.content.xtreamId)
            .limit(1);
        if (mapped.length > 0) {
            return mapped[0].epgChannelId;
        }

        return null;
    } catch {
        return null;
    }
}
