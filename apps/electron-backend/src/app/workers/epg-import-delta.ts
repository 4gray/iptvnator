import type BetterSqlite3 from 'better-sqlite3';
import { overlapsIncomingCoverage } from './epg-import-coverage';

// The worker always emits validated UTC milliseconds. Older caches can contain
// equivalent spellings and multiple candidates for the same instant. Leave
// those to the full reconciliation path, including its ranking of usable ends.
const canonical = (value: string) =>
    `(substr(${value}, 12, 2) < '24' AND strftime('%Y-%m-%dT%H:%M:%fZ', ${value}, '+0 days') IS ${value})`;

// Listed keys survive the archive cutoff, including dated rows. Expiring
// and reinserting them would churn every index and change their row IDs.
const classify = `
    INSERT INTO temp.epg_import_decisions (cached_id, sequence, action)
    SELECT p.id, i.sequence,
        CASE
            WHEN i.start IS NOT p.start AND
                (i.sequence IS NOT NULL OR NOT ${canonical('p.start')}) THEN 'legacy'
            WHEN p.start < @cutoff AND (i.sequence IS NULL
                OR p.channel_id NOT IN (SELECT channel_id FROM temp.epg_import_channels)) THEN 'expire'
            WHEN i.stop_at IS NULL AND p.stop <> '' AND
                (NOT ${canonical('p.stop')} OR p.stop <= p.start) THEN 'legacy'
            WHEN i.stop_at IS NULL AND (i.sequence IS NULL OR p.stop <> '')
                AND p.channel_id IN (SELECT channel_id FROM temp.epg_import_channels)
                AND ${overlapsIncomingCoverage('p.channel_id', "unixepoch(p.start, 'subsec')", "unixepoch(p.stop, 'subsec')")}
                THEN 'overlap'
            WHEN i.sequence IS NOT NULL AND (i.stop = '' OR i.stop = p.stop)
                AND i.description IS p.description AND i.category IS p.category
                AND i.icon_url IS p.icon_url AND i.rating IS p.rating
                AND i.episode_num IS p.episode_num THEN 'same'
        END
    FROM epg_programs p LEFT JOIN temp.epg_import_programmes i
        ON i.channel_id = p.channel_id AND i.start_at = unixepoch(p.start, 'subsec') AND i.title = p.title
    WHERE p.source_url = @sourceUrl
`;

export const EXPIRE_BY_ID = `
    DELETE FROM epg_programs WHERE id IN
        (SELECT cached_id FROM temp.epg_import_decisions WHERE action = 'expire')
`;
export const REMOVE_OVERLAPS_BY_ID = `
    DELETE FROM epg_programs WHERE id IN
        (SELECT cached_id FROM temp.epg_import_decisions WHERE action = 'overlap')
`;

export function prepareEpgDelta(
    db: BetterSqlite3.Database,
    sourceUrl: string,
    cutoff: string
): { version: number; unchanged: number } | undefined {
    const version = db.pragma('main.data_version', { simple: true }) as number;
    db.exec(`
        CREATE TEMP TABLE IF NOT EXISTS epg_import_decisions (
            cached_id INTEGER PRIMARY KEY,
            sequence INTEGER,
            action TEXT
        );
        DELETE FROM temp.epg_import_decisions;
        CREATE TEMP TABLE IF NOT EXISTS epg_import_unchanged (sequence INTEGER PRIMARY KEY);
        DELETE FROM temp.epg_import_unchanged;
    `);
    db.prepare(classify).run({ sourceUrl, cutoff });
    if (
        db
            .prepare(
                "SELECT 1 FROM temp.epg_import_decisions WHERE action = 'legacy' LIMIT 1"
            )
            .get()
    ) {
        return undefined;
    }
    const { changes: unchanged } = db
        .prepare(
            `INSERT INTO temp.epg_import_unchanged
        SELECT sequence FROM temp.epg_import_decisions WHERE action = 'same'`
        )
        .run();
    return { version, unchanged };
}
