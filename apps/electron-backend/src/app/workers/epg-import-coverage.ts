/** File-backed coverage contains only unions of actual incoming programme intervals. */
export const PREPARE_EPG_COVERAGE = `
    CREATE INDEX IF NOT EXISTS temp.epg_import_programme_times
        ON epg_import_programmes (channel_id, start_at, stop_at);
    CREATE INDEX IF NOT EXISTS temp.epg_import_programme_keys
        ON epg_import_programmes (channel_id, start, title);

    DELETE FROM temp.epg_import_coverage;

    INSERT INTO temp.epg_import_coverage (channel_id, start_at, stop_at)
    WITH ordered AS (
        SELECT channel_id, start_at, stop_at,
            MAX(stop_at) OVER (
                PARTITION BY channel_id ORDER BY start_at, stop_at, sequence
                ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
            ) AS prior_stop
        FROM temp.epg_import_programmes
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

/**
 * For disjoint windows, only the last window that starts before the cached
 * programme ends can overlap it. Its primary key supports that lookup.
 * A retained key can use the normal metadata upsert without FTS rewrites.
 */
export const DELETE_OVERLAPPED_EPG_PROGRAMMES = `
    DELETE FROM epg_programs
    WHERE source_url = @sourceUrl
      AND unixepoch(start, 'subsec') < unixepoch(stop, 'subsec')
      AND EXISTS (
          SELECT 1 FROM epg_channel_sources AS channel
          WHERE channel.channel_id = epg_programs.channel_id
            AND channel.source_url = @sourceUrl
      )
      AND (@canUpsert = 0 OR NOT EXISTS (
          SELECT 1 FROM temp.epg_import_programmes AS incoming
          WHERE incoming.channel_id = epg_programs.channel_id
            AND incoming.start = epg_programs.start
            AND incoming.title = epg_programs.title
      ))
      AND (
          SELECT coverage.stop_at FROM temp.epg_import_coverage AS coverage
          WHERE coverage.channel_id = epg_programs.channel_id
            AND coverage.start_at < unixepoch(epg_programs.stop, 'subsec')
          ORDER BY coverage.start_at DESC
          LIMIT 1
      ) > unixepoch(epg_programs.start, 'subsec')
`;
