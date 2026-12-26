import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import type { ExistingCategorySelectionRow } from '@iptvnator/shared/interfaces';

type Section = 'live' | 'movies' | 'series';
type Account = {
    serverUrl: string;
    username: string;
    password: string;
    origin: string | null;
    referrer: string | null;
};

function readAccount(
    db: Database.Database,
    sourceId: string
): Account | undefined {
    return db
        .prepare(
            "SELECT serverUrl, username, password, origin, referrer FROM playlists WHERE id=? AND type='xtream'"
        )
        .get(sourceId) as Account | undefined;
}

/** Only visibility and category identity leave the standalone database. No source
 * credentials, parental locks, favorites, history or media payloads are returned. */
export function readMatchingStandaloneCategorySelection(
    standalonePath: string,
    activePath: string,
    sourceId: string,
    section: Section
): ExistingCategorySelectionRow[] | null {
    if (
        !sourceId ||
        sourceId.length > 1024 ||
        !['live', 'movies', 'series'].includes(section) ||
        standalonePath === activePath
    )
        throw new Error('Invalid category import scope');
    if (!existsSync(standalonePath)) return null;
    const current = new Database(activePath, {
        readonly: true,
        fileMustExist: true,
        timeout: 250,
    });
    try {
        const legacy = new Database(standalonePath, {
            readonly: true,
            fileMustExist: true,
            timeout: 250,
        });
        try {
            return legacy.transaction(() => {
                const old = readAccount(legacy, sourceId);
                if (!old) return null;
                const now = readAccount(current, sourceId);
                if (
                    !now ||
                    !now.serverUrl ||
                    !now.username ||
                    !now.password ||
                    now.serverUrl !== old.serverUrl ||
                    now.username !== old.username ||
                    now.password !== old.password ||
                    (now.origin ?? '') !== (old.origin ?? '') ||
                    (now.referrer ?? '') !== (old.referrer ?? '')
                )
                    throw new Error(
                        'Standalone category source account does not match'
                    );
                // User-Agent is a transport setting, not an account identity, and is not imported.
                const columns = legacy
                    .prepare('PRAGMA table_info(categories)')
                    .all() as { name: string }[];
                const raw = columns.some((c) => c.name === 'raw_category_id')
                    ? 'raw_category_id'
                    : 'NULL';
                const rows = legacy
                    .prepare(
                        `SELECT xtream_id AS xtreamId, name, hidden, ${raw} AS rawCategoryId FROM categories WHERE playlist_id=? AND type=? LIMIT 10001`
                    )
                    .all(sourceId, section) as Array<
                    Omit<ExistingCategorySelectionRow, 'hidden'> & {
                        hidden: number;
                    }
                >;
                if (
                    rows.length > 10000 ||
                    rows.some(
                        (r) =>
                            !Number.isSafeInteger(r.xtreamId) ||
                            typeof r.name !== 'string' ||
                            (r.hidden !== 0 && r.hidden !== 1)
                    )
                )
                    throw new Error('Standalone category selection is invalid');
                return rows.map((r) => ({
                    xtreamId: r.xtreamId,
                    name: r.name,
                    hidden: r.hidden === 1,
                    rawCategoryId: r.rawCategoryId,
                }));
            })();
        } finally {
            legacy.close();
        }
    } finally {
        current.close();
    }
}
