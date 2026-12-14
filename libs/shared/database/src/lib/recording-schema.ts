import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type Database from 'better-sqlite3';

// No unique index: re-recording the same channel is a normal workflow, and
// playlist_id carries no FK so recordings survive source deletion.
export const RECORDINGS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS recordings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT,
      owner_pid INTEGER,
      status TEXT NOT NULL DEFAULT 'recording' CHECK (status IN ('scheduled', 'recording', 'completed', 'interrupted', 'failed')),
      recorder_kind TEXT NOT NULL DEFAULT 'mpv' CHECK (recorder_kind IN ('mpv', 'dvr-manual', 'dvr-scheduled')),
      file_path TEXT NOT NULL,
      file_size_bytes INTEGER,
      channel_name TEXT NOT NULL,
      channel_logo_url TEXT,
      playlist_id TEXT,
      playlist_name TEXT,
      source_type TEXT CHECK (source_type IN ('m3u', 'xtream', 'stalker')),
      epg_channel_id TEXT,
      program_title TEXT,
      program_description TEXT,
      program_start TEXT,
      program_stop TEXT,
      programs_json TEXT,
      error_message TEXT,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      stream_url TEXT,
      request_headers TEXT,
      dvr_source_json TEXT,
      scheduled_start TEXT,
      scheduled_stop TEXT,
      recording_directory TEXT,
      source_item_key TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
  )`;

export const RECORDINGS_BASE_INDEX_STATEMENTS = [
    `CREATE INDEX IF NOT EXISTS recordings_status_idx ON recordings(status)`,
    `CREATE INDEX IF NOT EXISTS recordings_file_path_idx ON recordings(file_path)`,
    `CREATE INDEX IF NOT EXISTS recordings_playlist_idx ON recordings(playlist_id)`,
];

export const RECORDINGS_INDEX_STATEMENTS = [
    ...RECORDINGS_BASE_INDEX_STATEMENTS,
    `CREATE INDEX IF NOT EXISTS recordings_scheduled_start_idx ON recordings(status, scheduled_start)`,
];

const DROP_RECORDINGS_INDEX_STATEMENTS = [
    `DROP INDEX IF EXISTS recordings_status_idx`,
    `DROP INDEX IF EXISTS recordings_file_path_idx`,
    `DROP INDEX IF EXISTS recordings_playlist_idx`,
    `DROP INDEX IF EXISTS recordings_scheduled_start_idx`,
];

const REQUIRED_DVR_SCHEMA_TOKENS = [
    `'scheduled'`,
    'recorder_kind',
    'stream_url',
    'request_headers',
    'dvr_source_json',
    'scheduled_start',
    'scheduled_stop',
    'recording_directory',
    'source_item_key',
] as const;

const HISTORICAL_RECORDING_COLUMNS = [
    'id',
    'session_id',
    'owner_pid',
    'status',
    'file_path',
    'file_size_bytes',
    'channel_name',
    'channel_logo_url',
    'playlist_id',
    'playlist_name',
    'source_type',
    'epg_channel_id',
    'program_title',
    'program_description',
    'program_start',
    'program_stop',
    'programs_json',
    'error_message',
    'started_at',
    'ended_at',
    'created_at',
    'updated_at',
] as const;

function hasDvrRecordingSchema(tableSql: string): boolean {
    return REQUIRED_DVR_SCHEMA_TOKENS.every((token) =>
        tableSql.includes(token)
    );
}

/**
 * Upgrade pre-DVR `recordings` tables transactionally while preserving
 * existing `mpv` rows, IDs, timestamps, and metadata.
 */
export function ensureRecordingsDvrSchema(sqliteDb: Database.Database): void {
    const row = sqliteDb
        .prepare(
            `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'recordings'`
        )
        .get() as { sql?: string } | undefined;
    if (!row?.sql) {
        return;
    }

    if (hasDvrRecordingSchema(row.sql)) {
        for (const statement of RECORDINGS_INDEX_STATEMENTS) {
            sqliteDb.exec(statement);
        }
        return;
    }

    const columnsSql = HISTORICAL_RECORDING_COLUMNS.join(', ');
    sqliteDb.transaction(() => {
        for (const dropIndexStmt of DROP_RECORDINGS_INDEX_STATEMENTS) {
            sqliteDb.exec(dropIndexStmt);
        }
        sqliteDb.exec('ALTER TABLE recordings RENAME TO recordings_dvr_legacy');
        sqliteDb.exec(RECORDINGS_TABLE_SQL);
        sqliteDb.exec(
            `INSERT INTO recordings (${columnsSql}, recorder_kind) SELECT ${columnsSql}, 'mpv' FROM recordings_dvr_legacy`
        );
        sqliteDb.exec('DROP TABLE recordings_dvr_legacy');
        for (const statement of RECORDINGS_INDEX_STATEMENTS) {
            sqliteDb.exec(statement);
        }
    })();
}

// Live-TV recordings table. Rows are created by the embedded-MPV and desktop
// DVR recorders, not by the download queue; playlist_id has no FK on purpose so
// recordings outlive the deletion of their source playlist.
export const recordings = sqliteTable(
    'recordings',
    {
        id: integer('id').primaryKey({ autoIncrement: true }),
        // Transient embedded-MPV session id, correlation/debugging only.
        sessionId: text('session_id'),
        // PID of the process that opened the recording. Startup recovery uses
        // it to leave rows owned by another live instance alone
        // (IPTVNATOR_ALLOW_MULTIPLE_INSTANCES).
        ownerPid: integer('owner_pid'),
        status: text('status', {
            enum: [
                'scheduled',
                'recording',
                'completed',
                'interrupted',
                'failed',
            ],
        })
            .notNull()
            .default('recording'),
        recorderKind: text('recorder_kind', {
            enum: ['mpv', 'dvr-manual', 'dvr-scheduled'],
        })
            .notNull()
            .default('mpv'),
        filePath: text('file_path').notNull(),
        fileSizeBytes: integer('file_size_bytes'),
        // Metadata snapshot captured at recording start (EPG is
        // time-sensitive; it cannot be reconstructed after the fact).
        channelName: text('channel_name').notNull(),
        channelLogoUrl: text('channel_logo_url'),
        playlistId: text('playlist_id'),
        playlistName: text('playlist_name'),
        sourceType: text('source_type', {
            enum: ['m3u', 'xtream', 'stalker'],
        }),
        epgChannelId: text('epg_channel_id'),
        programTitle: text('program_title'),
        programDescription: text('program_description'),
        programStart: text('program_start'),
        programStop: text('program_stop'),
        // Stop-time enrichment: JSON array of program snapshots overlapping
        // [started_at, ended_at] (a recording can span program boundaries).
        programsJson: text('programs_json'),
        errorMessage: text('error_message'),
        startedAt: text('started_at').notNull(),
        endedAt: text('ended_at'),
        // M3U only; NULL for Xtream/Stalker & MPV.
        streamUrl: text('stream_url'),
        // JSON filtered by STORED_HEADER_ALLOWLIST.
        requestHeaders: text('request_headers'),
        dvrSourceJson: text('dvr_source_json'),
        scheduledStart: text('scheduled_start'),
        scheduledStop: text('scheduled_stop'),
        recordingDirectory: text('recording_directory'),
        sourceItemKey: text('source_item_key'),
        createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
        updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
    },
    (table) => ({
        statusIdx: index('recordings_status_idx').on(table.status),
        filePathIdx: index('recordings_file_path_idx').on(table.filePath),
        playlistIdx: index('recordings_playlist_idx').on(table.playlistId),
        scheduledStartIdx: index('recordings_scheduled_start_idx').on(
            table.status,
            table.scheduledStart
        ),
    })
);

export type Recording = typeof recordings.$inferSelect;
export type NewRecording = typeof recordings.$inferInsert;
