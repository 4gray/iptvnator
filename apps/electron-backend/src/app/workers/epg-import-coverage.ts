/** File-backed coverage contains only unions of actual incoming programme intervals. */
export const PREPARE_EPG_COVERAGE = `
    CREATE INDEX IF NOT EXISTS temp.epg_import_programme_times
        ON epg_import_programmes (channel_id, start_at, stop_at);

    DELETE FROM temp.epg_import_coverage;

    INSERT INTO temp.epg_import_coverage (channel_id, start_at, stop_at)
    WITH ordered AS (
        SELECT channel_id, start_at, stop_at,
            MAX(stop_at) OVER (
                PARTITION BY channel_id ORDER BY start_at, stop_at, sequence
                ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
            ) AS prior_stop
        FROM temp.epg_import_programmes
        WHERE stop_at IS NOT NULL
    ), grouped AS (
        SELECT channel_id, start_at, stop_at,
            SUM(prior_stop IS NULL OR start_at > prior_stop) OVER (
                PARTITION BY channel_id ORDER BY start_at, stop_at
                RANGE UNBOUNDED PRECEDING
            ) AS coverage_group
        FROM ordered
    )
    SELECT channel_id, MIN(start_at), MAX(stop_at)
    FROM grouped
    GROUP BY channel_id, coverage_group;
`;

// Older imports could store ISO offsets without a colon.
function programmeEpoch(value: string): string {
    const trimmed = `trim(${value})`;
    return `COALESCE(
        unixepoch(${value}, 'subsec'),
        CASE WHEN substr(${trimmed}, -5) GLOB '[+-][0-9][0-9][0-9][0-9]'
            THEN unixepoch(substr(${trimmed}, 1, length(${trimmed}) - 2)
                           || ':' || substr(${trimmed}, -2), 'subsec')
        END
    )`;
}

function hasQualifiedTimestamp(value: string): string {
    return `(${value} = trim(${value}) AND unixepoch(${value}, 'subsec') IS NOT NULL
              AND (substr(${value}, -1) IN ('Z', 'z')
                   OR substr(${value}, -6) GLOB '[+-][0-9][0-9]:[0-9][0-9]'))`;
}

// Match timestamps by instant, but only reuse a cached spelling when the
// renderer can read it in the same timezone as SQLite.
export const MATCH_CACHED_EPG_PROGRAMME_KEYS = `
    INSERT INTO temp.epg_import_matches (sequence, cached_id, start, stop)
    WITH candidates AS (
        SELECT incoming.sequence, cached.id,
            CASE WHEN ${hasQualifiedTimestamp('cached.start')}
                THEN cached.start ELSE incoming.start END AS start,
            CASE
                WHEN incoming.stop_at IS NOT NULL THEN cached.stop
                WHEN ${programmeEpoch('cached.stop')} > incoming.start_at THEN
                    CASE WHEN ${hasQualifiedTimestamp('cached.stop')} THEN cached.stop
                         ELSE strftime('%Y-%m-%dT%H:%M:%fZ', ${programmeEpoch('cached.stop')}, 'unixepoch') END
                ELSE ''
            END AS stop,
            ROW_NUMBER() OVER (
                PARTITION BY incoming.sequence
                ORDER BY COALESCE(${programmeEpoch('cached.stop')} > incoming.start_at, 0) DESC,
                         cached.id DESC
            ) AS priority
        FROM epg_programs AS cached
        JOIN temp.epg_import_programmes AS incoming
          ON incoming.channel_id = cached.channel_id
         AND incoming.title = cached.title
         AND incoming.start_at = ${programmeEpoch('cached.start')}
        WHERE cached.source_url = @sourceUrl
          AND EXISTS (
              SELECT 1 FROM epg_channel_sources AS channel
              WHERE channel.channel_id = cached.channel_id AND channel.source_url = @sourceUrl
          )
          AND (
              (cached.start <> incoming.start AND NOT EXISTS (
                  SELECT 1 FROM epg_programs AS exact
                  WHERE exact.source_url = @sourceUrl
                    AND exact.channel_id = incoming.channel_id
                    AND exact.start = incoming.start
                    AND exact.title = incoming.title
              ))
              OR (cached.start = incoming.start AND incoming.stop_at IS NULL
                  AND cached.stop <> ''
                  AND (NOT ${hasQualifiedTimestamp('cached.stop')}
                       OR COALESCE(${programmeEpoch('cached.stop')} <= incoming.start_at, 1)))
          )
    )
    SELECT sequence, id, start, stop FROM candidates WHERE priority = 1
`;

export const RECONCILE_CACHED_EPG_PROGRAMME_KEYS = `
    UPDATE epg_programs AS cached
    SET start = matches.start, stop = matches.stop
    FROM temp.epg_import_matches AS matches
    WHERE cached.id = matches.cached_id
      AND (cached.start IS NOT matches.start OR cached.stop IS NOT matches.stop);

    UPDATE temp.epg_import_programmes AS incoming
    SET start = matches.start,
        payload = json_set(incoming.payload, '$.start', matches.start)
    FROM temp.epg_import_matches AS matches
    WHERE matches.sequence = incoming.sequence AND incoming.start <> matches.start;
`;

/**
 * For disjoint windows, only the last window starting before the cached end
 * can overlap it. With no valid end, the listing represents its start alone.
 */
export const DELETE_OVERLAPPED_EPG_PROGRAMMES = `
    WITH stored AS (
        SELECT id, channel_id, title, start,
            ${programmeEpoch('start')} AS start_at, ${programmeEpoch('stop')} AS stop_at
        FROM epg_programs
        WHERE source_url = @sourceUrl
          AND EXISTS (
              SELECT 1 FROM epg_channel_sources AS channel
              WHERE channel.channel_id = epg_programs.channel_id AND channel.source_url = @sourceUrl
          )
    ), cached AS (
        SELECT *, CASE WHEN stop_at > start_at THEN stop_at END AS end_at
        FROM stored WHERE start_at IS NOT NULL
    )
    DELETE FROM epg_programs
    WHERE id IN (
        SELECT cached.id FROM cached
        WHERE (@canUpsert = 0 OR NOT EXISTS (
            SELECT 1 FROM temp.epg_import_programmes AS incoming
            WHERE incoming.channel_id = cached.channel_id
              AND incoming.start_at = cached.start_at
              AND incoming.start = cached.start
              AND incoming.title = cached.title
              AND (incoming.stop_at IS NOT NULL OR cached.end_at IS NULL)
        ))
        AND (
            SELECT coverage.stop_at FROM temp.epg_import_coverage AS coverage
            WHERE coverage.channel_id = cached.channel_id
              AND coverage.start_at <= COALESCE(cached.end_at, cached.start_at)
              AND (cached.end_at IS NULL OR coverage.start_at < cached.end_at)
            ORDER BY coverage.start_at DESC
            LIMIT 1
        ) > cached.start_at
    )
`;
