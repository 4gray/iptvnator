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
    SELECT p.id, COALESCE(i.sequence, 0),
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
            WHEN i.sequence IS NOT NULL AND i.stop <> '' AND i.stop IS NOT p.stop THEN 'retime'
            WHEN i.sequence IS NOT NULL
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

export const EXCLUDE_UNCHANGED = `AND NOT EXISTS (
    SELECT 1 FROM temp.epg_import_decisions AS decision
    WHERE decision.action = 'same' AND decision.sequence = epg_import_programmes.sequence
)`;

export function prepareEpgDelta(
    db: BetterSqlite3.Database,
    sourceUrl: string,
    cutoff: string
): { version: number; unchanged: number; updateStop: boolean } | undefined {
    const version = db.pragma('main.data_version', { simple: true }) as number;
    // One file-backed key serves both deletion by action and matching by
    // staging sequence. Ignore only the CASE's NULL (no action) rows.
    db.exec(`
        CREATE TEMP TABLE IF NOT EXISTS epg_import_decisions (
            cached_id INTEGER NOT NULL,
            sequence INTEGER NOT NULL,
            action TEXT NOT NULL ON CONFLICT IGNORE,
            PRIMARY KEY (action, sequence, cached_id)
        ) WITHOUT ROWID;
        DELETE FROM temp.epg_import_decisions;
    `);
    db.prepare(classify).run({ sourceUrl, cutoff });
    const hasAction = db.prepare(
        'SELECT 1 FROM temp.epg_import_decisions WHERE action = ? LIMIT 1'
    );
    if (hasAction.get('legacy')) return undefined;
    const unchanged =
        db
            .prepare<[], number>(
                "SELECT COUNT(*) FROM temp.epg_import_decisions WHERE action = 'same'"
            )
            .pluck()
            .get() ?? 0;
    return { version, unchanged, updateStop: Boolean(hasAction.get('retime')) };
}
