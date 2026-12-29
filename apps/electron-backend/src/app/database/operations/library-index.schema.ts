import type BetterSqlite3 from 'better-sqlite3';

/**
 * The Library index: one row per saved movie or series with what its title
 * and category say (language, quality, year), its genres as bits and the key
 * that joins copies of one title across sources.
 *
 * An Xtream row points at `content` and `categories`. A row of a Stalker
 * catalog copy has `content_id` 0, the portal's id in `provider_id`, both of
 * its names in `names` for the search, and the negated id of a
 * `library_categories` row as `category_id`, which also says in which
 * section of the portal it lives.
 *
 * Derived data. The catalogs stay the source of truth, nothing here is user
 * data, and the tables exist only while the Library lab has been opened:
 * `ensureLibraryIndex` creates them and `dropLibraryIndex` removes them.
 * A change of the stored shape or of the reading rules bumps
 * `LIBRARY_INDEX_VERSION`, which rebuilds the index from nothing.
 *
 * `ix_library_new` covers every column a filter reads, so a filter that
 * matches little is answered from the index alone and never from the rows.
 */
export const LIBRARY_INDEX_VERSION = 4;
const VERSION_KEY = 'library-index:version';

const BULK_KEY = 'library-index:bulk';

const TABLES: readonly string[] = [
    `CREATE TABLE IF NOT EXISTS library_sources (
        no INTEGER PRIMARY KEY,
        playlist_id TEXT NOT NULL UNIQUE,
        stamp TEXT NOT NULL DEFAULT ''
    )`,
    `CREATE TABLE IF NOT EXISTS library_items (
        id INTEGER PRIMARY KEY,
        src INTEGER NOT NULL,
        kind INTEGER NOT NULL,
        content_id INTEGER NOT NULL,
        xtream_id INTEGER NOT NULL,
        category_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        key INTEGER NOT NULL,
        year INTEGER NOT NULL DEFAULT 0,
        lang TEXT,
        sub TEXT,
        quality INTEGER NOT NULL DEFAULT 0,
        genres INTEGER NOT NULL DEFAULT 0,
        added INTEGER NOT NULL DEFAULT 0,
        rating REAL NOT NULL DEFAULT 0,
        provider_id TEXT,
        names TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS library_categories (
        id INTEGER PRIMARY KEY,
        src INTEGER NOT NULL,
        type TEXT NOT NULL,
        category_id TEXT NOT NULL,
        UNIQUE (src, type, category_id)
    )`,
];

/** Name and definition of every index, in the order a bulk build adds them. */
const INDEXES: readonly (readonly [string, string])[] = [
    ['ix_library_src', 'library_items(src)'],
    [
        'ix_library_new',
        'library_items(kind, added, id, key, src, category_id, lang, sub, quality, year, genres)',
    ],
    ['ix_library_key', 'library_items(key, added, id)'],
    // From a hit of the title search to its row.
    ['ix_library_content', 'library_items(content_id)'],
    ['ix_library_title', 'library_items(kind, title COLLATE NOCASE, id)'],
    ['ix_library_year', 'library_items(kind, year, added, id)'],
    ['ix_library_rating', 'library_items(kind, rating, id)'],
];

/**
 * Bumped by every write to the index, so the reads' in-memory answers
 * (counts, facets) know when they are stale.
 */
let generation = 0;
export const libraryIndexGeneration = (): number => generation;
export const libraryIndexChanged = (): void => void generation++;

function appState(sqlite: BetterSqlite3.Database, key: string): string | null {
    const row = sqlite
        .prepare('SELECT value FROM app_state WHERE key = ?')
        .get(key) as { value: string } | undefined;
    return row?.value ?? null;
}

function setAppState(
    sqlite: BetterSqlite3.Database,
    key: string,
    value: string | null
): void {
    if (value === null) {
        sqlite.prepare('DELETE FROM app_state WHERE key = ?').run(key);
        return;
    }
    sqlite
        .prepare(
            `INSERT INTO app_state (key, value) VALUES (?, ?)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value`
        )
        .run(key, value);
}

/**
 * A first build writes the rows without their indexes and adds those at the
 * end: sorting four million rows once takes a fraction of the time of
 * inserting them into six growing indexes. Reads wait until it is over.
 */
export function beginLibraryBulkBuild(sqlite: BetterSqlite3.Database): void {
    sqlite.transaction(() => {
        for (const [name] of INDEXES)
            sqlite.exec(`DROP INDEX IF EXISTS ${name}`);
        setAppState(sqlite, BULK_KEY, '1');
    })();
    libraryIndexChanged();
}

export function isLibraryBulkBuild(sqlite: BetterSqlite3.Database): boolean {
    return appState(sqlite, BULK_KEY) === '1';
}

/** Adds the next missing index; true once none is missing. */
export function finishLibraryBulkBuildStep(
    sqlite: BetterSqlite3.Database
): boolean {
    const present = new Set(
        (
            sqlite
                .prepare(
                    `SELECT name FROM sqlite_master
                     WHERE type = 'index' AND tbl_name = 'library_items'`
                )
                .all() as { name: string }[]
        ).map((row) => row.name)
    );
    const next = INDEXES.find(([name]) => !present.has(name));
    if (next) {
        sqlite.exec(`CREATE INDEX IF NOT EXISTS ${next[0]} ON ${next[1]}`);
        return false;
    }
    setAppState(sqlite, BULK_KEY, null);
    libraryIndexChanged();
    return true;
}

export function dropLibraryIndex(sqlite: BetterSqlite3.Database): void {
    sqlite.exec(
        `DROP TABLE IF EXISTS library_items;
         DROP TABLE IF EXISTS library_categories;
         DROP TABLE IF EXISTS library_sources;`
    );
    setAppState(sqlite, VERSION_KEY, null);
    setAppState(sqlite, BULK_KEY, null);
    libraryIndexChanged();
}

export function ensureLibraryIndex(sqlite: BetterSqlite3.Database): void {
    if (appState(sqlite, VERSION_KEY) === String(LIBRARY_INDEX_VERSION)) return;
    sqlite.transaction(() => {
        dropLibraryIndex(sqlite);
        for (const statement of TABLES) sqlite.exec(statement);
        for (const [name, on] of INDEXES) {
            sqlite.exec(`CREATE INDEX IF NOT EXISTS ${name} ON ${on}`);
        }
        setAppState(sqlite, VERSION_KEY, String(LIBRARY_INDEX_VERSION));
    })();
}

/** Whether the index can be read: it exists and no first build is running. */
export function libraryIndexExists(sqlite: BetterSqlite3.Database): boolean {
    return (
        appState(sqlite, VERSION_KEY) === String(LIBRARY_INDEX_VERSION) &&
        !isLibraryBulkBuild(sqlite)
    );
}
