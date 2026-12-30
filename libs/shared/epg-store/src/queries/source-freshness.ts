import { and, eq, isNotNull } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { EpgDatabase } from './read-context';

export async function isEpgSourceFresh(
    db: EpgDatabase,
    url: string,
    cutoffTime: string
): Promise<boolean> {
    const result = await db
        .select({ updatedAt: schema.epgChannelSources.updatedAt })
        .from(schema.epgChannelSources)
        .where(
            and(
                eq(schema.epgChannelSources.sourceUrl, url),
                isNotNull(schema.epgChannelSources.updatedAt)
            )
        )
        .limit(1);

    return !!(
        result.length > 0 &&
        result[0].updatedAt &&
        result[0].updatedAt >= cutoffTime
    );
}
