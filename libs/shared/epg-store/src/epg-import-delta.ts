import type BetterSqlite3 from 'better-sqlite3';
import { overlapsIncomingCoverage } from './epg-import-coverage';

// The worker always emits validated UTC milliseconds. Older caches can contain
// equivalent spellings and multiple candidates for the same instant. Leave
// those to the full reconciliation path, including its ranking of usable ends.
const canonical = (value: string) =>
    `(substr(${value}, 12, 2) < '24' AND strftime('%Y-%m-%dT%H:%M:%fZ', ${value}, '+0 days') IS ${value})`;

// Listed keys survive the archive cutoff, including dated rows. Expiring
// and reinserting them would churn every index and change their row IDs.
const classify = (same: string) => `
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
                AND i.episode_num IS p.episode_num THEN ${same}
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

const EXCLUDE_UNCHANGED = `AND NOT EXISTS (
    SELECT 1 FROM temp.epg_import_decisions AS decision
    WHERE decision.action = 'same' AND decision.sequence = epg_import_programmes.sequence
)`;

// A few reschedules should not rewrite three time indexes on every metadata
// edit. Bound the UPDATE FROM work set and keep dense changes on the upsert.
export function applySparseReschedules(
    db: BetterSqlite3.Database,
    retimed: number,
    pending: number
): boolean {
    if (!retimed) return true;
    if (retimed >= pending || retimed > 10_000) return false;
    db.exec(`
        UPDATE epg_programs AS p
        SET stop = i.stop, description = i.description, category = i.category,
            icon_url = i.icon_url, rating = i.rating, episode_num = i.episode_num
        FROM temp.epg_import_decisions AS d
        JOIN temp.epg_import_programmes AS i ON i.sequence = d.sequence
        WHERE d.action = 'retime' AND p.id = d.cached_id
          AND i.channel_id IN (SELECT channel_id FROM temp.epg_import_channels)
    `);
    // Keep these keys in the ordered INSERT so AUTOINCREMENT advances as before.
    // The upsert's payload guard skips the already applied changes.
    return true;
}

// A dense, 1-based staging sequence needs one bit per listing. Keep the
// existing disk-backed key for small imports and above the 1 MiB budget.
function trackMatches(db: BetterSqlite3.Database, total: number) {
    if (total <= 1000 || total > 8 * 1024 * 1024) return undefined;
    const bits = new Uint8Array(Math.ceil(total / 8));
    let count = 0;
    db.function(
        'epg_import_mark_same',
        { directOnly: true },
        (sequence: number) => {
            const index = sequence - 1;
            bits[index >> 3] |= 1 << (index & 7);
            count++;
            // The decision table ignores NULL actions.
            return null;
        }
    );
    db.function(
        'epg_import_changed',
        { directOnly: true },
        (sequence: number) => {
            const index = sequence - 1;
            return bits[index >> 3] & (1 << (index & 7)) ? 0 : 1;
        }
    );
    return () => count;
}

export function prepareEpgDelta(
    db: BetterSqlite3.Database,
    sourceUrl: string,
    cutoff: string,
    total: number
) {
    const version = db.pragma('main.data_version', { simple: true }) as number;
    // Rebuild both sets on retry, including after a cancelled publication.
    const matches = trackMatches(db, total);
    db.exec(`
        CREATE TEMP TABLE IF NOT EXISTS epg_import_decisions (
            cached_id INTEGER NOT NULL,
            sequence INTEGER NOT NULL,
            action TEXT NOT NULL ON CONFLICT IGNORE,
            PRIMARY KEY (action, sequence, cached_id)
        ) WITHOUT ROWID;
        DELETE FROM temp.epg_import_decisions;
    `);
    const same = matches ? 'epg_import_mark_same(i.sequence)' : "'same'";
    db.prepare(classify(same)).run({ sourceUrl, cutoff });
    const count = db
        .prepare<[string], number>(
            'SELECT COUNT(*) FROM temp.epg_import_decisions WHERE action = ?'
        )
        .pluck();
    if (count.get('legacy')) return undefined;
    return {
        version,
        unchanged: matches?.() ?? count.get('same') ?? 0,
        excludeUnchanged: matches
            ? 'AND epg_import_changed(sequence)'
            : EXCLUDE_UNCHANGED,
        retimed: count.get('retime') ?? 0,
    };
}
