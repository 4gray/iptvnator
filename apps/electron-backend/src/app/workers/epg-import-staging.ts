import type BetterSqlite3 from 'better-sqlite3';
import { EpgImportCancelledError } from './epg-cancel-signal';
import { PREPARE_EPG_COVERAGE } from './epg-import-coverage';
import {
    epgProgrammeTitle,
    type ParsedChannel,
    type ParsedProgram,
} from './epg-streaming-parser';

type StagingTable = 'epg_import_channels' | 'epg_import_programmes';
type StagedRow = { sequence: number; payload: string };

export interface EpgCommitCancelHooks {
    shouldAbort?: () => boolean;
    onBeforeCommit?: () => boolean;
}

/** Keeps streamed batches off the live guide until the entire XML is valid. */
export class EpgImportStaging {
    private committed = false;
    private readonly stageChannels: (rows: ParsedChannel[]) => void;
    private readonly stageProgrammes: (rows: ParsedProgram[]) => void;

    constructor(
        private readonly db: BetterSqlite3.Database,
        private readonly applyChannels: (
            rows: ParsedChannel[],
            clear: boolean
        ) => void,
        private readonly applyProgrammes: (rows: ParsedProgram[]) => void,
        private readonly replaceCoveredProgrammes: () => void,
        private readonly preparePublication?: () => void
    ) {
        // Connection-private, file-backed tables keep JS memory bounded and
        // hold no live-database write lock while the source is downloading.
        db.pragma('temp_store = FILE');
        db.pragma('temp.cache_size = -2048');
        db.exec(`
            CREATE TEMP TABLE epg_import_channels (
                sequence INTEGER PRIMARY KEY,
                channel_id TEXT NOT NULL,
                payload TEXT NOT NULL
            );
            CREATE INDEX temp.epg_import_channels_by_id
                ON epg_import_channels(channel_id);
            CREATE TEMP TABLE epg_import_programmes (
                sequence INTEGER PRIMARY KEY,
                payload TEXT NOT NULL,
                channel_id TEXT NOT NULL,
                start TEXT NOT NULL,
                title TEXT NOT NULL,
                start_at REAL NOT NULL,
                stop_at REAL,
                UNIQUE (channel_id, start_at, title)
            );
            CREATE TEMP TABLE epg_import_matches (
                sequence INTEGER NOT NULL,
                priority INTEGER NOT NULL,
                cached_id INTEGER NOT NULL,
                start TEXT NOT NULL,
                stop TEXT NOT NULL,
                PRIMARY KEY (sequence, priority)
            ) WITHOUT ROWID;
            CREATE TEMP TABLE epg_import_coverage (
                channel_id TEXT NOT NULL,
                start_at REAL NOT NULL,
                stop_at REAL NOT NULL,
                PRIMARY KEY (channel_id, start_at)
            ) WITHOUT ROWID;
        `);
        const stageChannel = db.prepare(
            'INSERT INTO epg_import_channels (channel_id, payload) VALUES (@channelId, @payload)'
        );
        this.stageChannels = db.transaction((rows: ParsedChannel[]) => {
            for (const row of rows)
                stageChannel.run({
                    channelId: row.id,
                    payload: JSON.stringify(row),
                });
        });

        const stageProgramme = db.prepare(`
            INSERT INTO epg_import_programmes
                (payload, channel_id, start, title, start_at, stop_at)
            SELECT @payload, @channel, @start, @title,
                   unixepoch(@start, 'subsec'), unixepoch(@stop, 'subsec')
            WHERE unixepoch(@start, 'subsec') IS NOT NULL
              AND (@stop = '' OR unixepoch(@start, 'subsec') < unixepoch(@stop, 'subsec'))
            ON CONFLICT (channel_id, start_at, title) DO UPDATE SET
                payload = CASE WHEN excluded.stop_at IS NULL AND epg_import_programmes.stop_at IS NOT NULL
                    THEN json_set(excluded.payload, '$.stop', json_extract(epg_import_programmes.payload, '$.stop'))
                    ELSE excluded.payload END,
                start = excluded.start,
                stop_at = COALESCE(excluded.stop_at, epg_import_programmes.stop_at)
        `);
        this.stageProgrammes = db.transaction((rows: ParsedProgram[]) => {
            for (const row of rows) {
                stageProgramme.run({
                    payload: JSON.stringify(row),
                    channel: row.channel,
                    start: row.start,
                    stop: row.stop,
                    title: epgProgrammeTitle(row),
                });
            }
        });
    }

    insertChannels(rows: ParsedChannel[]): void {
        this.assertPending();
        this.stageChannels(rows);
    }

    insertPrograms(rows: ParsedProgram[]): void {
        this.assertPending();
        this.stageProgrammes(rows);
    }

    countProgrammes(): number {
        this.assertPending();
        return (
            this.db
                .prepare<[], number>(
                    'SELECT COUNT(*) FROM temp.epg_import_programmes'
                )
                .pluck()
                .get() ?? 0
        );
    }

    commit(
        onCommitProgress?: (committedPrograms: number) => void,
        cancelHooks?: EpgCommitCancelHooks
    ): void {
        this.assertPending();
        this.assertNotCancelled(cancelHooks);
        this.preparePublication?.();
        this.db.exec(PREPARE_EPG_COVERAGE);
        this.assertNotCancelled(cancelHooks);
        const publish = this.db.transaction(() => {
            let clear = true;
            this.readBatches<ParsedChannel>(
                'epg_import_channels',
                100,
                (rows) => {
                    this.assertNotCancelled(cancelHooks);
                    this.applyChannels(rows, clear);
                    clear = false;
                }
            );
            this.assertNotCancelled(cancelHooks);
            this.replaceCoveredProgrammes();
            let committedPrograms = 0;
            let nextReportAt = 10_000;
            this.readBatches<ParsedProgram>(
                'epg_import_programmes',
                1000,
                (rows) => {
                    this.assertNotCancelled(cancelHooks);
                    this.applyProgrammes(rows);
                    committedPrograms += rows.length;
                    if (onCommitProgress && committedPrograms >= nextReportAt) {
                        onCommitProgress(committedPrograms);
                        nextReportAt = committedPrograms + 10_000;
                    }
                }
            );
            if (cancelHooks?.onBeforeCommit && !cancelHooks.onBeforeCommit()) {
                throw new EpgImportCancelledError();
            }
        });
        // Wait for the writer lock before touching the main schema. A
        // deferred WAL snapshot can become stale before the first write.
        publish.immediate();
        this.committed = true;
        // Closing the owning connection discards all temporary rows, including
        // after a parse error, failed commit or worker termination.
    }

    private assertNotCancelled(cancelHooks?: EpgCommitCancelHooks): void {
        if (cancelHooks?.shouldAbort?.()) {
            throw new EpgImportCancelledError();
        }
    }

    private readBatches<T>(
        table: StagingTable,
        limit: number,
        apply: (rows: T[]) => void
    ): void {
        const select = this.db.prepare(`
            SELECT sequence, payload FROM ${table}
            WHERE sequence > ? ORDER BY sequence LIMIT ?
        `);
        let sequence = 0;
        for (;;) {
            const rows = select.all(sequence, limit) as StagedRow[];
            if (rows.length === 0) return;
            apply(rows.map((row) => JSON.parse(row.payload) as T));
            sequence = rows[rows.length - 1].sequence;
        }
    }

    private assertPending(): void {
        if (this.committed) throw new Error('EPG import has already committed');
    }
}
