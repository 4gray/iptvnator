import { isSqlTraceEnabled, traceSqlStatement } from '../services/debug-trace';
import { sql } from 'drizzle-orm';
import { epgReader } from '@iptvnator/shared/database/epg-cache';
import type { DatabaseInstance } from '@iptvnator/shared/database';
import { getDatabase } from './connection';
import * as schema from '@iptvnator/shared/database/schema';
import { drizzle } from 'drizzle-orm/better-sqlite3';

const guides = new WeakMap<DatabaseInstance['$client'], DatabaseInstance>();

export function guideDatabase(db: DatabaseInstance): DatabaseInstance {
    const catalog = db.$client;
    if (!catalog?.open) return db;
    const reader = epgReader(
        catalog,
        isSqlTraceEnabled()
            ? (statement) => traceSqlStatement('sql-main', statement)
            : undefined
    );
    if (reader === catalog) return db;
    let guide = guides.get(reader);
    if (!guide) {
        guide = drizzle(reader, { schema });
        guides.set(reader, guide);
    }
    return guide;
}

export async function getGuideDatabase(): Promise<DatabaseInstance> {
    return guideDatabase(await getDatabase());
}

// A fresh cache has no planner statistics. DISTINCT can walk the entire
// programme index on the main thread. Seek to each next source instead.
export function cachedEpgSources(guide: DatabaseInstance) {
    return guide.all<{ url: string }>(sql`
        WITH RECURSIVE sources(url) AS (
            SELECT MIN(source_url) FROM epg_programs
            UNION ALL
            SELECT (SELECT MIN(source_url) FROM epg_programs WHERE source_url > sources.url)
            FROM sources WHERE url IS NOT NULL
        )
        SELECT url FROM sources WHERE url IS NOT NULL
        UNION SELECT source_url FROM epg_channels
        UNION SELECT source_url FROM epg_channel_sources
    `);
}
