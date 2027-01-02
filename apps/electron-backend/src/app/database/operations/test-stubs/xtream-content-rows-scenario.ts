import assert from 'node:assert/strict';
import { asc, eq } from 'drizzle-orm';
import { initDatabase } from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../../database.types';
import type { XtreamContentValue } from '../xtream-content-operation-steps';
import {
    insertXtreamContentRows,
    updateXtreamContentRows,
} from '../xtream-content-rows';
import { assertTitleIndexMatchesRows } from './xtream-merge-refresh-catalog';

const SWITCH = 'IPTVNATOR_DISABLE_XTREAM_SET_WRITES';

const movie = (xtreamId: number, title: string): XtreamContentValue => ({
    categoryId: 0,
    rawCategoryId: '007',
    title,
    rating: '7.10',
    added: '1700000000',
    catalogAdded: 1700000000,
    posterUrl: 'https://art.example.test/a.jpg?x="1"&y=\\2',
    genre: 'Drama',
    xtreamId,
    type: 'movie',
});
const ROWS: XtreamContentValue[] = [
    movie(9, 'Quote "One" \\ and \\u0041'),
    movie(3, 'Éclair Спорт 体育 🎬'),
    // Half of a surrogate pair, a NUL and a line separator.
    movie(4, 'Broken \ud83c tail'),
    movie(5, 'Nul \u0000 and \u2028 inside'),
    movie(9, 'The same item again'),
    { ...movie(Number.MAX_SAFE_INTEGER, ''), rating: '', posterUrl: '' },
    {
        categoryId: 0,
        title: 'Synthetic Channel',
        rating: '',
        added: '',
        posterUrl: '',
        epgChannelId: 'synthetic.one',
        tvArchive: 1,
        tvArchiveDuration: 7,
        directSource: 'http://stream.example.test/1',
        xtreamId: 9,
        type: 'live',
    },
];

function write(db: AppDatabase, playlistId: string, perRow: boolean) {
    if (perRow) process.env[SWITCH] = '1';
    else delete process.env[SWITCH];
    db.insert(schema.playlists)
        .values({ id: playlistId, name: playlistId, type: 'xtream' })
        .run();
    const [{ id: categoryId }] = db
        .insert(schema.categories)
        .values({ playlistId, name: 'Films', type: 'movies', xtreamId: 1 })
        .returning({ id: schema.categories.id })
        .all();
    const read = () =>
        db
            .select()
            .from(schema.content)
            .where(eq(schema.content.categoryId, categoryId))
            .orderBy(asc(schema.content.id))
            .all();
    const values = ROWS.map((row) => ({ ...row, categoryId }));
    db.transaction((tx) => insertXtreamContentRows(tx, values));
    const inserted = read();
    db.update(schema.content)
        .set({ tmdbId: 5, backdropUrl: 'https://art.example.test/b.jpg' })
        .where(eq(schema.content.categoryId, categoryId))
        .run();
    db.transaction((tx) => {
        const [first, second, third] = inserted;
        updateXtreamContentRows(
            tx,
            [{ id: first.id, value: { ...values[0], title: 'Retitled 🎬' } }],
            true
        );
        updateXtreamContentRows(
            tx,
            [
                { id: second.id, value: { ...values[1], rating: '8.4' } },
                {
                    id: third.id,
                    // Everything optional is gone from the new answer.
                    value: {
                        ...values[2],
                        title: third.title,
                        rawCategoryId: undefined,
                        catalogAdded: undefined,
                        genre: undefined,
                    },
                },
            ],
            false
        );
    });
    assertTitleIndexMatchesRows(db);
    const plain = (rows: typeof inserted) =>
        rows.map(({ id: _id, categoryId: _category, ...row }) => row);
    return { inserted: plain(inserted), updated: plain(read()) };
}

async function main() {
    const db = (await initDatabase()) as AppDatabase;
    const sets = write(db, 'sets', false);
    const perRow = write(db, 'per-row', true);

    assert.deepEqual(sets, perRow);
    assert.deepEqual(
        sets.inserted.map(({ type, xtreamId }) => [type, xtreamId]),
        [
            ['movie', 9],
            ['movie', 3],
            ['movie', 4],
            ['movie', 5],
            ['movie', Number.MAX_SAFE_INTEGER],
            ['live', 9],
        ]
    );
    assert.equal(sets.inserted[2].title, 'Broken \ufffd tail');
    assert.deepEqual(
        sets.updated
            .map(({ title, rating, tmdbId }) => [title, rating, tmdbId])
            .slice(0, 2),
        [
            ['Retitled 🎬', '7.10', null],
            ['Éclair Спорт 体育 🎬', '8.4', 5],
        ]
    );
    process.stdout.write(`${JSON.stringify({ passed: true })}\n`);
}

main().catch((error: unknown) => {
    process.stderr.write(`${(error as Error).stack}\n`);
    process.exit(1);
});
