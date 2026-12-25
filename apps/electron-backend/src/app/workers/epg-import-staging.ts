import type BetterSqlite3 from 'better-sqlite3';
import {
    CREATE_EPG_START_INSTANT_INDEX,
    EPG_CACHE_SCHEMA,
    EPG_CACHE_SOURCE_INDEXES,
    epgCacheReady,
} from '@iptvnator/shared/database/epg-cache';
import { EpgImportCancelledError } from './epg-cancel-signal';
import { prepareEpgCoverage } from './epg-import-coverage';
import {
    epgProgrammeTitle,
    type ParsedChannel,
    type ParsedProgram,
} from '@iptvnator/shared/epg-parser';

type StagedRow = { sequence: number; payload: string };

export interface EpgCommitCancelHooks {
    shouldAbort?: () => boolean;
    onBeforeCommit?: () => boolean;
}

function canStreamPublication(
    db: BetterSqlite3.Database,
    total: number
): boolean {
    if (
        total <= 1000 ||
        process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] === '1'
    )
        return false;
    // With triggers SQLite can buffer the SELECT before writing the first row.
    // Keep bounded statements so progress and cancellation follow actual writes.
    return !db
        .prepare(
            `
        SELECT 1 FROM main.sqlite_schema WHERE type='trigger' AND tbl_name='epg_programs' COLLATE NOCASE
        UNION ALL
        SELECT 1 FROM temp.sqlite_schema WHERE type='trigger' AND tbl_name='epg_programs' COLLATE NOCASE
        LIMIT 1
    `
        )
        .get();
}

// SQLite omits IF NOT EXISTS in sqlite_schema. Check both definitions
// exactly so a custom, unique or partial index never qualifies by name.
function hasGuideIndex(db: BetterSqlite3.Database, ddl: string): boolean {
    return !!db
        .prepare(
            "SELECT 1 FROM main.sqlite_schema WHERE type='index' AND tbl_name='epg_programs' AND sql=?"
        )
        .get(ddl.replace(' IF NOT EXISTS', ''));
}

function maintainGuideIndexes(db: BetterSqlite3.Database, total: number): void {
    if (total < 10_000 || !epgCacheReady(db)) return;
    // Each short key is already the leftmost column of a range index.
    for (const [prefix, column, range, columns] of [
        ['channel', 'channel_id', 'time_range', 'channel_id, start, stop'],
        [
            'source',
            'source_url',
            'source_time_range',
            'source_url, channel_id, start, stop',
        ],
    ]) {
        const name = `idx_epg_programs_${prefix}`;
        const short = `CREATE INDEX IF NOT EXISTS ${name} ON epg_programs(${column})`;
        const covering = `CREATE INDEX idx_epg_programs_${range} ON epg_programs(${columns})`;
        if (process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] === '1') {
            db.exec(short);
        } else if (hasGuideIndex(db, short) && hasGuideIndex(db, covering)) {
            db.exec(`DROP INDEX main.${name}`);
        }
    }
}

// Build secondary indexes once for a large first load. Use only our
// definitions, keeping the unique key, optional indexes and rollback intact.
function deferEmptyGuideIndexes(
    db: BetterSqlite3.Database,
    total: number
): string[] {
    if (
        total < 10_000 ||
        process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] === '1' ||
        !epgCacheReady(db) ||
        db.prepare('SELECT 1 FROM epg_programs LIMIT 1').get()
    )
        return [];

    const restore: string[] = [];
    for (const ddl of [
        ...EPG_CACHE_SCHEMA,
        ...EPG_CACHE_SOURCE_INDEXES,
        CREATE_EPG_START_INSTANT_INDEX,
    ]) {
        const name =
            /^CREATE INDEX IF NOT EXISTS (idx_epg_programs_\w+) ON epg_programs\(/.exec(
                ddl
            )?.[1];
        if (!name || !hasGuideIndex(db, ddl)) continue;
        db.exec(`DROP INDEX main.${name}`);
        restore.push(ddl);
    }
    return restore;
}

// Only the placeholder count varies. Every provider value stays bound.
function prepareProgrammeBatch(db: BetterSqlite3.Database, size: number) {
    const values = Array(size).fill('(?,?,?,?,?,?,?,?,?)').join(',');
    // OFFSET prevents SQLite from flattening the batch and evaluating the
    // two timestamps again for the filter. Stream the payload, without a spool.
    const barrier = size > 1 ? 'LIMIT -1 OFFSET 0' : '';
    return db.prepare(`
        WITH incoming(channel_id, start, stop, title, description, category, icon_url, rating, episode_num)
            AS (VALUES ${values}),
        timed AS (
            SELECT *, unixepoch(start, 'subsec') AS start_at, unixepoch(stop, 'subsec') AS stop_at
            FROM incoming ${barrier}
        )
        INSERT INTO epg_import_programmes
            (channel_id, start, stop, title, description, category, icon_url, rating, episode_num, start_at, stop_at)
        SELECT * FROM timed
        WHERE start_at IS NOT NULL AND (stop = '' OR start_at < stop_at)
        ON CONFLICT (channel_id, start_at, title) DO UPDATE SET
            start = excluded.start,
            stop = COALESCE(NULLIF(excluded.stop, ''), epg_import_programmes.stop),
            stop_at = COALESCE(excluded.stop_at, epg_import_programmes.stop_at),
            description = excluded.description,
            category = excluded.category,
            icon_url = excluded.icon_url,
            rating = excluded.rating,
            episode_num = excluded.episode_num
    `);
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
        private readonly applyProgrammes: (first: number, last: number) => void,
        private readonly replaceCoveredProgrammes: (
            total: number,
            checkpointSql: string
        ) => void,
        private readonly preparePublication?: (total: number) => void
    ) {
        // Connection-private, file-backed tables keep JS memory bounded and
        // hold no live-database write lock while the source is downloading.
        db.pragma('temp_store = FILE');
        // Larger temporary pages fit more descriptions inline. Set the cache
        // budget in KiB after selecting the page size, before any temp DDL.
        const fast = process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] !== '1';
        if (fast) db.pragma('temp.page_size = 16384');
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
                channel_id TEXT NOT NULL,
                start TEXT NOT NULL,
                title TEXT NOT NULL,
                start_at REAL NOT NULL,
                stop_at REAL,
                stop TEXT NOT NULL,
                description TEXT,
                category TEXT,
                icon_url TEXT,
                rating TEXT,
                episode_num TEXT,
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

        const batchSize = fast ? 250 : 1;
        const batch = prepareProgrammeBatch(db, batchSize);
        const single = batchSize === 1 ? batch : prepareProgrammeBatch(db, 1);
        this.stageProgrammes = db.transaction((rows: ParsedProgram[]) => {
            const args: (string | null)[] = [];
            for (let offset = 0; offset < rows.length;) {
                const full = offset + batchSize <= rows.length;
                const end = offset + (full ? batchSize : 1);
                args.length = 0;
                while (offset < end) {
                    const row = rows[offset++];
                    args.push(
                        row.channel,
                        row.start,
                        row.stop,
                        epgProgrammeTitle(row),
                        row.desc?.[0]?.value || null,
                        row.category?.[0]?.value || null,
                        row.icon?.[0]?.src || null,
                        row.rating?.[0]?.value || null,
                        row.episodeNum?.[0]?.value || null
                    );
                }
                (full ? batch : single).run(args);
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
                    'SELECT MAX(sequence) FROM temp.epg_import_programmes'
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
        const total = this.countProgrammes();
        prepareEpgCoverage(this.db, () => this.assertNotCancelled(cancelHooks));
        this.preparePublication?.(total);
        this.assertNotCancelled(cancelHooks);
        let reported = 0;
        const checkpoint = (done: number) => {
            // A wholly unchanged source skips the INSERT and its SQL callbacks.
            while (reported + 10_000 <= done) {
                reported += 10_000;
                onCommitProgress?.(reported);
            }
            this.assertNotCancelled(cancelHooks);
            return 1;
        };
        const publish = this.db.transaction(() => {
            maintainGuideIndexes(this.db, total);
            let clear = true;
            this.readChannels((rows) => {
                this.assertNotCancelled(cancelHooks);
                this.applyChannels(rows, clear);
                clear = false;
            });
            this.assertNotCancelled(cancelHooks);
            const bulk = canStreamPublication(this.db, total);
            if (bulk)
                this.db.function(
                    'epg_import_checkpoint',
                    { directOnly: true },
                    checkpoint
                );
            // The staging key is dense. Poll before processing each next thousand
            // while SQLite streams the entire source through one statement.
            this.replaceCoveredProgrammes(
                total,
                bulk
                    ? `AND CASE WHEN sequence > 1 AND sequence % 1000 = 1
                        THEN epg_import_checkpoint(sequence - 1) ELSE 1 END`
                    : ''
            );
            const indexes = deferEmptyGuideIndexes(this.db, total);
            const step = bulk ? total : 1000;
            for (let first = 1; first <= total; first += step) {
                this.assertNotCancelled(cancelHooks);
                const last = Math.min(first + step - 1, total);
                this.applyProgrammes(first, last);
                checkpoint(last);
            }
            for (const ddl of indexes) {
                this.assertNotCancelled(cancelHooks);
                this.db.exec(ddl);
            }
            if (cancelHooks?.onBeforeCommit && !cancelHooks.onBeforeCommit()) {
                throw new EpgImportCancelledError();
            }
        });
        // Wait for the writer lock before touching the main schema. A
        // deferred WAL snapshot can become stale before the first write.
        // Keep the larger working set local to writes on the dedicated guide.
        // Negative cache_size values are in KiB. Respect custom page budgets.
        const boost =
            total >= 100_000 &&
            process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] !== '1' &&
            process.env['IPTVNATOR_DISABLE_EPG_WAL_TUNING'] !== '1' &&
            epgCacheReady(this.db) &&
            this.db.pragma('main.cache_size', { simple: true }) === -8192;
        if (boost) this.db.pragma('main.cache_size = -32768');
        try {
            publish.immediate();
            this.committed = true;
        } finally {
            if (boost) this.db.pragma('main.cache_size = -8192');
        }
        // Closing the owning connection discards all temporary rows, including
        // after a parse error, failed commit or worker termination.
    }

    private assertNotCancelled(cancelHooks?: EpgCommitCancelHooks): void {
        if (cancelHooks?.shouldAbort?.()) {
            throw new EpgImportCancelledError();
        }
    }

    private readChannels(apply: (rows: ParsedChannel[]) => void): void {
        const select = this.db.prepare(`
            SELECT sequence, payload FROM epg_import_channels
            WHERE sequence > ? ORDER BY sequence LIMIT 100
        `);
        let sequence = 0;
        for (;;) {
            const rows = select.all(sequence) as StagedRow[];
            if (rows.length === 0) return;
            apply(rows.map((row) => JSON.parse(row.payload) as ParsedChannel));
            sequence = rows[rows.length - 1].sequence;
        }
    }

    private assertPending(): void {
        if (this.committed) throw new Error('EPG import has already committed');
    }
}
