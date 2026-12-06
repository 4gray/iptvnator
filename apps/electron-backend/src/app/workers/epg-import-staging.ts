import type BetterSqlite3 from 'better-sqlite3';
import { EpgImportCancelledError } from './epg-cancel-signal';
import type { ParsedChannel, ParsedProgram } from './epg-streaming-parser';

type StagingTable = 'epg_import_channels' | 'epg_import_programmes';
type StagedRow = { sequence: number; payload: string };

export interface ChannelCoverageWindow {
    readonly start: string;
    readonly stop: string;
}

interface MutableCoverageInterval {
    startMs: number;
    stopMs: number;
}

/** Merge adjacent programmes separated by <= 24h so sparse multi-day holes keep cached middle days intact. */
const COVERAGE_MERGE_GAP_MS = 24 * 60 * 60 * 1000;

export interface EpgCommitCancelHooks {
    shouldAbort?: () => boolean;
    onBeforeCommit?: () => boolean;
}

/** Keeps streamed batches off the live guide until the entire XML is valid. */
export class EpgImportStaging {
    private committed = false;
    private readonly channelCoverage = new Map<
        string,
        MutableCoverageInterval[]
    >();
    private readonly stageChannels: (rows: ParsedChannel[]) => void;
    private readonly stageProgrammes: (rows: ParsedProgram[]) => void;

    constructor(
        private readonly db: BetterSqlite3.Database,
        private readonly applyChannels: (
            rows: ParsedChannel[],
            clear: boolean
        ) => void,
        private readonly applyProgrammes: (rows: ParsedProgram[]) => void,
        private readonly clearChannelWindows?: (
            channelId: string,
            windows: readonly ChannelCoverageWindow[]
        ) => void
    ) {
        // Connection-private, file-backed tables keep JS memory bounded and
        // hold no live-database write lock while the source is downloading.
        db.pragma('temp_store = FILE');
        db.pragma('temp.cache_size = -2048');
        db.exec(`
            CREATE TEMP TABLE epg_import_channels (
                sequence INTEGER PRIMARY KEY, payload TEXT NOT NULL
            );
            CREATE TEMP TABLE epg_import_programmes (
                sequence INTEGER PRIMARY KEY, payload TEXT NOT NULL
            );
        `);
        this.stageChannels = this.createWriter('epg_import_channels');
        this.stageProgrammes = this.createWriter('epg_import_programmes');
    }

    insertChannels(rows: ParsedChannel[]): void {
        this.assertPending();
        this.stageChannels(rows);
    }

    insertPrograms(rows: ParsedProgram[]): void {
        this.assertPending();
        this.stageProgrammes(rows);
        this.recordCoverage(rows);
    }

    commit(
        onCommitProgress?: (committedPrograms: number) => void,
        cancelHooks?: EpgCommitCancelHooks
    ): void {
        this.assertPending();
        this.db.transaction(() => {
            let clear = true;
            this.readBatches<ParsedChannel>(
                'epg_import_channels',
                100,
                (rows) => {
                    if (cancelHooks?.shouldAbort?.()) {
                        throw new EpgImportCancelledError();
                    }
                    this.applyChannels(rows, clear);
                    clear = false;
                }
            );
            if (this.clearChannelWindows) {
                for (const [channelId, intervals] of this.channelCoverage) {
                    if (cancelHooks?.shouldAbort?.()) {
                        throw new EpgImportCancelledError();
                    }
                    this.clearChannelWindows(
                        channelId,
                        intervals.map(({ startMs, stopMs }) => ({
                            start: new Date(startMs).toISOString(),
                            stop: new Date(stopMs).toISOString(),
                        }))
                    );
                }
            }
            let committedPrograms = 0;
            let nextReportAt = 10_000;
            this.readBatches<ParsedProgram>(
                'epg_import_programmes',
                1000,
                (rows) => {
                    if (cancelHooks?.shouldAbort?.()) {
                        throw new EpgImportCancelledError();
                    }
                    this.applyProgrammes(rows);
                    committedPrograms += rows.length;
                    if (
                        onCommitProgress &&
                        committedPrograms >= nextReportAt
                    ) {
                        onCommitProgress(committedPrograms);
                        nextReportAt = committedPrograms + 10_000;
                    }
                }
            );
            if (cancelHooks?.onBeforeCommit && !cancelHooks.onBeforeCommit()) {
                throw new EpgImportCancelledError();
            }
        })();
        this.committed = true;
        // Closing the owning connection discards all temporary rows, including
        // after a parse error, failed commit or worker termination.
    }

    private createWriter<T>(table: StagingTable): (rows: T[]) => void {
        const insert = this.db.prepare(
            `INSERT INTO ${table} (payload) VALUES (?)`
        );
        return this.db.transaction((rows: T[]) => {
            for (const row of rows) insert.run(JSON.stringify(row));
        });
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

    private recordCoverage(rows: ParsedProgram[]): void {
        for (const row of rows) {
            if (!row.channel) continue;
            const startMs = Date.parse(row.start);
            const stopMs = Date.parse(row.stop);
            if (
                !Number.isFinite(startMs) ||
                !Number.isFinite(stopMs) ||
                stopMs <= startMs
            ) {
                continue;
            }
            const intervals = this.channelCoverage.get(row.channel);
            if (!intervals) {
                this.channelCoverage.set(row.channel, [{ startMs, stopMs }]);
                continue;
            }
            const last = intervals[intervals.length - 1];
            if (startMs >= last.startMs) {
                if (startMs <= last.stopMs + COVERAGE_MERGE_GAP_MS) {
                    if (stopMs > last.stopMs) last.stopMs = stopMs;
                } else {
                    intervals.push({ startMs, stopMs });
                }
                continue;
            }
            let insertAt = 0;
            while (
                insertAt < intervals.length &&
                intervals[insertAt].stopMs + COVERAGE_MERGE_GAP_MS < startMs
            ) {
                insertAt++;
            }
            let mergedStart = startMs;
            let mergedStop = stopMs;
            let endAt = insertAt;
            while (
                endAt < intervals.length &&
                intervals[endAt].startMs <= mergedStop + COVERAGE_MERGE_GAP_MS
            ) {
                mergedStart = Math.min(mergedStart, intervals[endAt].startMs);
                mergedStop = Math.max(mergedStop, intervals[endAt].stopMs);
                endAt++;
            }
            intervals.splice(insertAt, endAt - insertAt, {
                startMs: mergedStart,
                stopMs: mergedStop,
            });
        }
    }
}
