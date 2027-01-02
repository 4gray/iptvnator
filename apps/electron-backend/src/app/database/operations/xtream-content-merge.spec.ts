import type { SQL } from 'drizzle-orm';
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import type { AppDatabase } from '../database.types';
import { disarmXtreamCatalogMerge } from './xtream-catalog-merge-state';
import { writeXtreamContent } from './xtream-content-merge';
import type { StoredContentRow } from './xtream-content-merge-plan';
import {
    writeXtreamContentValues,
    type XtreamContentValue,
} from './xtream-content-operation-steps';

// Four changed rows per commit instead of 10,000, so that a handful of rows
// already needs more than one commit.
jest.mock('./catalog-deletion', () => ({ CONTENT_ROWS_PER_TRANSACTION: 4 }));
jest.mock('./xtream-catalog-merge-state', () => ({
    disarmXtreamCatalogMerge: jest.fn(),
}));
jest.mock('./xtream-content-operation-steps', () => ({
    writeXtreamContentValues: jest.fn(async () => ({
        success: true,
        count: 3,
    })),
}));

type Write =
    | { kind: 'delete'; ids: unknown[] }
    | {
          kind: 'update';
          renamed: boolean;
          clearsMetadata: boolean;
          rows: unknown[][];
      }
    | { kind: 'positions'; pairs: [number, number][] }
    | { kind: 'details'; pairs: [number, string | null, string | null][] }
    | { kind: 'insert'; xtreamIds: number[] };

function value(
    xtreamId: number,
    overrides: Partial<XtreamContentValue> = {}
): XtreamContentValue {
    return {
        categoryId: 1,
        title: `Synthetic Film ${xtreamId}`,
        rating: '7.1',
        added: '1700000000',
        catalogAdded: 1700000000,
        posterUrl: `https://art.example.test/${xtreamId}.jpg`,
        epgChannelId: null,
        tvArchive: null,
        tvArchiveDuration: null,
        directSource: null,
        xtreamId,
        type: 'movie',
        ...overrides,
    };
}

function stored(id: number, xtreamId: number): StoredContentRow {
    const source = value(xtreamId);
    return {
        id,
        categoryId: source.categoryId,
        xtreamId,
        title: source.title,
        rating: source.rating,
        added: source.added,
        catalogAdded: source.catalogAdded ?? null,
        posterUrl: source.posterUrl,
        epgChannelId: null,
        tvArchive: null,
        tvArchiveDuration: null,
        directSource: null,
        genre: null,
        providerOrder: null,
    };
}

function params(statement: SQL): unknown[] {
    return new SQLiteSyncDialect().sqlToQuery(statement).params;
}

/** Records what each commit writes; reads return the saved rows. */
function createDb(rows: StoredContentRow[]) {
    const commits: Write[][] = [];
    let commit: Write[] = [];
    const tx = {
        select: () => ({
            from: () => ({
                crossJoin: () => ({ where: () => ({ all: () => rows }) }),
            }),
        }),
        delete: () => ({
            where: (condition: SQL) => ({
                run: () =>
                    commit.push({ kind: 'delete', ids: params(condition) }),
            }),
        }),
        run: (statement: SQL) => {
            const { sql } = new SQLiteSyncDialect().sqlToQuery(statement);
            const rows = JSON.parse(String(params(statement)[0]));
            if (sql.startsWith('INSERT')) {
                commit.push({
                    kind: 'insert',
                    xtreamIds: rows.map((row: unknown[]) => row[12]),
                });
            } else if (sql.includes('rating = ')) {
                commit.push({
                    kind: 'update',
                    renamed: sql.includes('title = '),
                    clearsMetadata: sql.includes('tmdb_id = NULL'),
                    rows,
                });
            } else {
                commit.push({
                    kind: sql.includes('SET genre') ? 'details' : 'positions',
                    pairs: rows,
                });
            }
        },
    };
    const transaction = jest.fn<
        unknown,
        [(transaction: typeof tx) => unknown, unknown]
    >((write) => {
        commit = [];
        commits.push(commit);
        return write(tx);
    });

    return {
        commits,
        db: { transaction } as unknown as AppDatabase,
        transaction,
    };
}

describe('writeXtreamContent', () => {
    beforeEach(() => jest.clearAllMocks());

    it('imports the answer as before when no merge is armed', async () => {
        const { db, transaction } = createDb([]);
        const values = [value(1)];

        await expect(
            writeXtreamContent(db, 'playlist-1', 'movie', values, false)
        ).resolves.toEqual({ success: true, count: 3 });

        expect(writeXtreamContentValues).toHaveBeenCalledWith(
            db,
            values,
            undefined
        );
        expect(transaction).not.toHaveBeenCalled();
        expect(disarmXtreamCatalogMerge).not.toHaveBeenCalled();
    });

    it('applies a small difference in the transaction that read the saved rows', async () => {
        const { commits, db, transaction } = createDb([
            stored(10, 1),
            stored(11, 2),
            stored(12, 3),
        ]);
        const onProgress = jest.fn();

        await expect(
            writeXtreamContent(
                db,
                'playlist-1',
                'movie',
                [
                    value(1, { rating: '8.4' }),
                    value(2, { title: 'Synthetic Film Renamed' }),
                    value(4),
                ],
                true,
                { onProgress }
            )
        ).resolves.toEqual({ success: true, count: 3 });

        expect(transaction).toHaveBeenCalledTimes(1);
        expect(transaction.mock.calls[0][1]).toEqual({ behavior: 'immediate' });
        // Removals, then changes, then additions: two rows never share a
        // provider ID on the way.
        expect(commits[0].map(({ kind }) => kind)).toEqual([
            'delete',
            'update',
            'update',
            'insert',
        ]);
        expect(commits[0][0]).toEqual({ kind: 'delete', ids: [12] });
        const [renamed, rated] = commits[0].filter(
            (write) => write.kind === 'update'
        );
        // Metadata resolved for a title goes with the title, not with a
        // rating, and a row that keeps its title does not name that column.
        expect(renamed).toEqual({
            kind: 'update',
            renamed: true,
            clearsMetadata: true,
            rows: [expect.arrayContaining([11, 'Synthetic Film Renamed'])],
        });
        expect(rated).toEqual({
            kind: 'update',
            renamed: false,
            clearsMetadata: false,
            rows: [expect.arrayContaining(['8.4', 10])],
        });
        expect(commits[0][3]).toEqual({ kind: 'insert', xtreamIds: [4] });
        expect(disarmXtreamCatalogMerge).toHaveBeenCalledWith(
            db,
            'playlist-1',
            ['movie']
        );
        expect(onProgress).toHaveBeenCalledWith({
            phase: 'saving-content',
            current: 3,
            total: 3,
            increment: 3,
        });
    });

    it('writes the columns a live answer carries and clears the ones it omits', async () => {
        const { commits, db } = createDb([stored(10, 1), stored(11, 2)]);

        await writeXtreamContent(
            db,
            'playlist-1',
            'live',
            [
                value(1, {
                    type: 'live',
                    epgChannelId: 'synthetic.one',
                    tvArchive: 1,
                    tvArchiveDuration: 7,
                    directSource: 'http://stream.example.test/1',
                }),
                value(2, {
                    type: 'live',
                    rating: '6.0',
                    catalogAdded: undefined,
                    epgChannelId: undefined,
                    tvArchive: undefined,
                    tvArchiveDuration: undefined,
                    directSource: undefined,
                }),
            ],
            true
        );

        // raw category, rating, added, catalog date, poster, guide, archive,
        // archive days, direct source, genre, row ID
        const poster = (id: number) => `https://art.example.test/${id}.jpg`;
        expect(commits[0]).toEqual([
            expect.objectContaining({
                renamed: false,
                rows: [
                    [
                        ...[null, '7.1', '1700000000', 1700000000, poster(1)],
                        ...['synthetic.one', 1, 7],
                        ...['http://stream.example.test/1', null, 10],
                    ],
                    [
                        ...[null, '6.0', '1700000000', null, poster(2)],
                        ...[null, null, null, null, null, 11],
                    ],
                ],
            }),
        ]);
    });

    it('fills the genre and raw category ID of rows saved without them in one statement', async () => {
        const { commits, db } = createDb([stored(10, 1), stored(11, 2)]);

        await writeXtreamContent(
            db,
            'playlist-1',
            'movie',
            [
                value(1, { genre: 'Drama', rawCategoryId: '007' }),
                value(2, { genre: 'Comedy' }),
            ],
            true
        );

        expect(commits).toEqual([
            [
                {
                    kind: 'details',
                    pairs: [
                        [10, 'Drama', '007'],
                        [11, 'Comedy', null],
                    ],
                },
            ],
        ]);
    });

    it('moves the kept rows in one statement when a new item has no room between them', async () => {
        const { commits, db } = createDb([stored(10, 1), stored(11, 2)]);

        await writeXtreamContent(
            db,
            'playlist-1',
            'movie',
            [value(1), value(9), value(2)],
            true
        );

        expect(commits[0].map(({ kind }) => kind)).toEqual([
            'positions',
            'insert',
        ]);
        const [positions] = commits[0];
        expect(
            positions.kind === 'positions' && positions.pairs.map(([id]) => id)
        ).toEqual([10, 11]);
    });

    it('writes a difference above one commit in several and stops at a cancelled checkpoint', async () => {
        const rows = [1, 2, 3, 4, 5, 6].map((id) => stored(9 + id, id));
        const renamed = rows.map(({ xtreamId }) =>
            value(xtreamId, { title: `Synthetic Film Renamed ${xtreamId}` })
        );

        const finished = createDb(rows);
        await writeXtreamContent(
            finished.db,
            'playlist-1',
            'movie',
            renamed,
            true
        );
        // The plan's own transaction writes nothing; two commits follow.
        const written = (commits: Write[][]) =>
            commits.map(
                (commit) =>
                    commit.flatMap((write) =>
                        write.kind === 'update' ? write.rows : []
                    ).length
            );
        expect(written(finished.commits)).toEqual([0, 4, 2]);
        expect(disarmXtreamCatalogMerge).toHaveBeenCalledTimes(1);

        jest.clearAllMocks();
        const cancelled = createDb(rows);
        const checkpoint = jest
            .fn()
            .mockResolvedValueOnce(undefined)
            .mockResolvedValueOnce(undefined)
            .mockRejectedValueOnce(new Error('cancelled'));
        await expect(
            writeXtreamContent(
                cancelled.db,
                'playlist-1',
                'movie',
                renamed,
                true,
                { checkpoint }
            )
        ).rejects.toThrow('cancelled');
        // The first commit stays; the marker stays armed for the next
        // refresh to finish the list.
        expect(written(cancelled.commits)).toEqual([0, 4]);
        expect(disarmXtreamCatalogMerge).not.toHaveBeenCalled();
    });
});
