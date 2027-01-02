import assert from 'node:assert/strict';
import { sql } from 'drizzle-orm';
import { XTREAM_DATABASE_PERFORMANCE_PHASE } from '@iptvnator/shared/interfaces';
import { initDatabase } from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../../database.types';
import { saveCategories } from '../category.operations';
import { persistContentMetadataIfMissing } from '../content-metadata.operations';
import { clearXtreamImportCache, saveContent } from '../content.operations';
import { addFavorite, getFavorites } from '../favorites.operations';
import { createRecordingOperationPhaseCapture } from '../performance-phase-capture.test-helpers';
import { addRecentItem, getRecentItems } from '../recently-viewed.operations';
import { deleteXtreamContent } from '../xtream.operations';
import {
    answer,
    assertTitleIndexMatchesRows,
    countContentWrites,
    countRawCategoryProofTransitions,
    type Film,
    importMovies,
    mergeArmed,
    movieCatalog,
    movieCategories,
    movieRowIds,
    refreshMovies,
    titleMatches,
} from './xtream-merge-refresh-catalog';

type Scenario = (db: AppDatabase) => Promise<void>;

const film = (id: number, category: number, name?: string): Film => ({
    id,
    category,
    name,
});
const SAVED = answer(
    [201, 202, 203],
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((id) =>
        film(id, id <= 4 ? 201 : id <= 8 ? 202 : 203)
    )
);
// Category 203 is gone and 204 is new; 202 is renamed and now listed first.
// Film 7 is gone, 2 is renamed, 3 has new artwork, 4 moved to another
// category, 20-22 are new at the front, in the middle and at the end, and
// the provider lists film 1 twice.
const CHANGED = answer(
    [[202, 'Synthetic Films 202 Renamed'], 201, 204],
    [
        film(20, 201),
        film(1, 201),
        film(2, 201, 'Synthetic Film 2 Retitled'),
        film(21, 204),
        { id: 3, category: 201, icon: 'https://art.example.test/3-new.jpg' },
        film(4, 202),
        film(5, 202),
        film(6, 202),
        film(8, 202),
        film(22, 202),
        film(1, 201, 'Synthetic Film 1 Listed Twice'),
    ]
);

/** The same rows, in the same order, as a first import of the answer. */
function assertSameAsFirstImport(db: AppDatabase, reference = 'reference') {
    const named = (playlistId: string) =>
        movieCategories(db, playlistId).map(({ xtreamId, name }) => [
            xtreamId,
            name,
        ]);
    assert.deepEqual(movieCatalog(db, 'p'), movieCatalog(db, reference));
    assert.deepEqual(named('p'), named(reference));
    assertTitleIndexMatchesRows(db);
}

/** A category-only rename invalidates four retained raw witnesses; only
 * the three still listed films can regain that exact proof on content refresh. */
function assertRenamedCategoryProofTransitions(
    transitions: ReturnType<ReturnType<typeof countRawCategoryProofTransitions>>
) {
    assert.deepEqual(transitions, [
        { item: 5, from: '202', to: null },
        { item: 5, from: null, to: '202' },
        { item: 6, from: '202', to: null },
        { item: 6, from: null, to: '202' },
        { item: 7, from: '202', to: null },
        { item: 8, from: '202', to: null },
        { item: 8, from: null, to: '202' },
    ]);
}

const changedAnswer: Scenario = async (db) => {
    await importMovies(db, 'p', SAVED);
    await importMovies(db, 'reference', CHANGED);
    const before = movieRowIds(db, 'p');
    const categoriesBefore = movieCategories(db, 'p');
    const rowOf = (item: number) => before.get(item) as number;
    for (const item of [2, 4, 7]) await addFavorite(db, rowOf(item), 'p');
    for (const item of [3, 7]) await addRecentItem(db, rowOf(item), 'p');
    await persistContentMetadataIfMissing(db, rowOf(1), { tmdbId: 101 });
    await persistContentMetadataIfMissing(db, rowOf(2), { tmdbId: 102 });
    db.run(sql`UPDATE categories SET hidden = 1
        WHERE playlist_id = 'p' AND xtream_id = 201`);
    const writes = countContentWrites(db);
    const proofs = countRawCategoryProofTransitions(db);

    assert.deepEqual(await refreshMovies(db, 'p', CHANGED), {
        success: true,
        count: 10,
    });

    // Preserve the original eight ordinary writes plus exactly the seven
    // required raw-category proof transitions across the rename.
    assert.deepEqual(writes(), { delete: 6, insert: 4, update: 15 });
    assertRenamedCategoryProofTransitions(proofs());
    assertSameAsFirstImport(db);
    const after = movieRowIds(db, 'p');
    for (const item of [1, 2, 3, 5, 6, 8])
        assert.equal(after.get(item), before.get(item), `row of film ${item}`);
    assert.notEqual(after.get(4), before.get(4));
    assert.equal(mergeArmed(db, 'p'), false);

    const categories = movieCategories(db, 'p');
    const categoryId = (rows: typeof categories, xtreamId: number) =>
        rows.find((row) => row.xtreamId === xtreamId)?.id;
    for (const xtreamId of [201, 202])
        assert.equal(
            categoryId(categories, xtreamId),
            categoryId(categoriesBefore, xtreamId)
        );
    assert.deepEqual(
        categories.map(({ xtreamId, hidden }) => [xtreamId, hidden]),
        [
            [202, 0],
            [201, 1],
            [204, 0],
        ]
    );

    assert.deepEqual(titleMatches(db, 'p', 'Retitled'), [2]);
    assert.deepEqual(titleMatches(db, 'p', 'Film 7'), []);
    const metadata = db.all<{ item: number; tmdb: number | null }>(sql`
        SELECT xtream_id AS item, tmdb_id AS tmdb FROM content
        WHERE id IN (${rowOf(1)}, ${rowOf(2)}) ORDER BY xtream_id`);
    assert.deepEqual(metadata, [
        { item: 1, tmdb: 101 },
        { item: 2, tmdb: null },
    ]);

    const favorites = new Map(
        (await getFavorites(db, 'p')).map((row) => [row.xtream_id, row])
    );
    assert.equal(favorites.get(2)?.id, rowOf(2));
    assert.equal(favorites.get(2)?.catalog_status, 'present');
    assert.equal(favorites.get(4)?.id, after.get(4));
    assert.equal(favorites.get(7)?.catalog_status, 'missing');
    assert.deepEqual(
        (await getRecentItems(db, 'p')).map((row) => row.xtream_id),
        [3]
    );

    // From here on every row has a position with room around it.
    const later = answer(
        [[202, 'Synthetic Films 202 Renamed'], 201, 204],
        [
            film(30, 204),
            ...CHANGED.streams.slice(0, 5).map(toFilm),
            film(31, 201),
            ...CHANGED.streams.slice(5, 10).map(toFilm),
            film(32, 202),
        ]
    );
    await importMovies(db, 'reference-later', later);
    writes();
    await refreshMovies(db, 'p', later);
    assert.deepEqual(writes(), { insert: 3 });
    assertSameAsFirstImport(db, 'reference-later');

    await refreshMovies(db, 'p', later);
    assert.deepEqual(writes(), {});
    assertSameAsFirstImport(db, 'reference-later');
};

function toFilm(stream: Record<string, unknown>): Film {
    return {
        id: Number(stream['stream_id']),
        category: Number(stream['category_id']),
        name: String(stream['name']),
        icon: String(stream['stream_icon']),
    };
}

const largeChange: Scenario = async (db) => {
    const films = (suffix: string) =>
        Array.from({ length: 10_200 }, (_, index) =>
            film(index + 1, 201, `Synthetic Film ${index + 1}${suffix}`)
        );
    await importMovies(db, 'p', answer([201], films('')));
    const retitled = answer([201], films(' Retitled'));
    await importMovies(db, 'reference', retitled);
    const before = movieRowIds(db, 'p');
    const writes = countContentWrites(db);
    const written = () =>
        db.all<{ rows: number }>(
            sql`SELECT count(*) AS rows FROM content_writes`
        )[0].rows;

    // More changed rows than one commit holds. Cancelling after the first
    // commit leaves it written and the type marked as unfinished.
    const cancellation = new Error('synthetic cancellation');
    await deleteXtreamContent(
        db,
        'p',
        undefined,
        undefined,
        ['movie'],
        undefined,
        true
    );
    await saveCategories(db, 'p', retitled.categories, 'movies');
    await assert.rejects(
        saveContent(db, 'p', retitled.streams, 'movie', {
            checkpoint: () => {
                if (written() > 0) throw cancellation;
            },
        }),
        (error) => error === cancellation
    );
    assert.deepEqual(writes(), { update: 10_000 });
    assert.equal(mergeArmed(db, 'p'), true);
    assert.deepEqual(
        db.all(sql`SELECT value FROM app_state
            WHERE key = 'xtream-import-status:p:movie'`),
        [{ value: 'importing' }]
    );

    // The next refresh writes the rest: the rows are those of a first
    // import, and every one of them is still the row it was.
    assert.deepEqual(await refreshMovies(db, 'p', retitled), {
        success: true,
        count: 10_200,
    });
    assert.deepEqual(writes(), { update: 200 });
    assert.deepEqual(movieRowIds(db, 'p'), before);
    assertSameAsFirstImport(db);
    assert.equal(mergeArmed(db, 'p'), false);
};

const markerLifecycle: Scenario = async (db) => {
    await importMovies(db, 'p', SAVED);
    const writes = countContentWrites(db);
    const recording = createRecordingOperationPhaseCapture();
    const invalidate = (retainRows: boolean) =>
        deleteXtreamContent(
            db,
            'p',
            undefined,
            recording.capture,
            ['movie'],
            undefined,
            retainRows
        );

    await invalidate(true);
    assert.equal(mergeArmed(db, 'p'), true);
    assert.equal(mergeArmed(db, 'p', 'live'), false);
    assert.deepEqual(writes(), {});
    // The phase a benchmark waits for is still reported, with nothing done.
    assert.deepEqual(
        recording.events.find(
            ({ boundary, phase }) =>
                boundary === 'end' &&
                phase ===
                    XTREAM_DATABASE_PERFORMANCE_PHASE.SQLITE_XTREAM_DELETE_WRITE_TRANSACTIONS
        )?.metadata,
        { itemCount: 0 }
    );

    // A refresh that stopped here leaves the whole saved catalog; whoever
    // saves the type next brings it in line with what the provider answers.
    await saveCategories(db, 'p', CHANGED.categories, 'movies');
    await saveContent(db, 'p', CHANGED.streams, 'movie');
    await importMovies(db, 'reference', CHANGED);
    assertSameAsFirstImport(db);
    assert.equal(mergeArmed(db, 'p'), false);

    // Without the marker a save into a type that has rows changes nothing.
    writes();
    assert.deepEqual(await saveContent(db, 'p', SAVED.streams, 'movie'), {
        success: true,
        count: 10,
    });
    assert.deepEqual(writes(), {});

    await invalidate(true);
    await clearXtreamImportCache(db, 'p', 'movie');
    assert.equal(mergeArmed(db, 'p'), false);
    assert.equal(movieRowIds(db, 'p').size, 0);

    await importMovies(db, 'p', SAVED);
    await invalidate(true);
    await invalidate(false);
    assert.equal(mergeArmed(db, 'p'), false);
    assert.equal(movieRowIds(db, 'p').size, 0);
};

const liveOrder: Scenario = async (db) => {
    const channels = (ids: number[], archive = 0) =>
        ids.map((id) => ({
            stream_id: id,
            name: `Synthetic Channel ${id}`,
            category_id: '101',
            epg_channel_id: `synthetic.${id}`,
            tv_archive: id === 3 ? archive : 0,
        }));
    const categories = [
        { category_id: '101', category_name: 'Synthetic Live' },
    ];
    const listed = () =>
        db
            .all<{ item: number; archive: number }>(
                sql`
            SELECT xtream_id AS item, tv_archive AS archive FROM content
            WHERE type = 'live' ORDER BY coalesce(provider_order, id), id`
            )
            .map(({ item, archive }) => [item, archive]);
    await saveCategories(db, 'p', categories, 'live');
    await saveContent(db, 'p', channels([1, 2, 3, 4, 5]), 'live');

    await deleteXtreamContent(
        db,
        'p',
        undefined,
        undefined,
        ['live'],
        undefined,
        true
    );
    await saveCategories(db, 'p', categories, 'live');
    await saveContent(db, 'p', channels([1, 6, 2, 3, 5, 4], 1), 'live');

    assert.deepEqual(listed(), [
        [1, 0],
        [6, 0],
        [2, 0],
        [3, 1],
        [5, 0],
        [4, 0],
    ]);
};

/** A catalog saved before the genre column existed, refreshed twice. */
const genreFill: Scenario = async (db) => {
    const genres = [
        'Drama, Crime',
        'Боевик / "Комедия"',
        undefined,
        'Synthetic Genre',
    ];
    const withGenres = {
        ...SAVED,
        streams: SAVED.streams.map((stream, index) => ({
            ...stream,
            genre: genres[index % genres.length],
        })),
    };
    const saved = () =>
        db
            .all<{ genre: string | null }>(
                sql`SELECT genre FROM content ORDER BY xtream_id`
            )
            .map(({ genre }) => genre);
    const expected = withGenres.streams.map(({ genre }) => genre ?? null);
    await importMovies(db, 'p', SAVED);
    const before = movieRowIds(db, 'p');
    assert.deepEqual(new Set(saved()), new Set([null]));
    const writes = countContentWrites(db);

    await refreshMovies(db, 'p', withGenres);
    assert.deepEqual(saved(), expected);
    assert.deepEqual(writes(), { update: 9 });
    assert.deepEqual(movieRowIds(db, 'p'), before);
    assertTitleIndexMatchesRows(db);

    await refreshMovies(db, 'p', withGenres);
    assert.deepEqual(writes(), {});
};

/**
 * A catalog saved before the raw category column existed: a refresh fills
 * it without touching the title index, which only a write of `title` does.
 */
const rawCategoryFill: Scenario = async (db) => {
    await importMovies(db, 'p', SAVED);
    db.run(sql`UPDATE content SET raw_category_id = NULL`);
    const before = movieRowIds(db, 'p');
    db.run(sql`CREATE TEMP TABLE title_writes (item INTEGER NOT NULL)`);
    db.run(sql`CREATE TEMP TRIGGER count_title_write
        AFTER UPDATE OF id, title ON main.content BEGIN
            INSERT INTO title_writes VALUES (new.xtream_id);
        END`);
    const writes = countContentWrites(db);

    await refreshMovies(db, 'p', SAVED);
    assert.deepEqual(
        db
            .all<{ raw: string | null }>(
                sql`SELECT raw_category_id AS raw FROM content
                    ORDER BY xtream_id`
            )
            .map(({ raw }) => raw),
        SAVED.streams.map((stream) => stream['category_id'])
    );
    assert.deepEqual(writes(), { update: SAVED.streams.length });
    assert.deepEqual(db.all(sql`SELECT item FROM title_writes`), []);
    assert.deepEqual(movieRowIds(db, 'p'), before);
    assertTitleIndexMatchesRows(db);

    await refreshMovies(db, 'p', SAVED);
    assert.deepEqual(writes(), {});
};

const SCENARIOS: Record<string, Scenario> = {
    'genre-fill': genreFill,
    'raw-category-fill': rawCategoryFill,
    'changed-answer': changedAnswer,
    'large-change': largeChange,
    'marker-lifecycle': markerLifecycle,
    'live-order': liveOrder,
};

async function main() {
    assert(process.env['IPTVNATOR_E2E_DATA_DIR']);
    const scenario = SCENARIOS[process.argv[2]];
    assert(scenario, `unknown scenario ${process.argv[2]}`);
    const db = await initDatabase();
    await db.insert(schema.playlists).values([
        { id: 'p', name: 'Synthetic Source', type: 'xtream' },
        { id: 'reference', name: 'Synthetic Reference', type: 'xtream' },
        { id: 'reference-later', name: 'Synthetic Later', type: 'xtream' },
    ]);
    await scenario(db);
    process.stdout.write('merge verified');
}

void main().catch((error: unknown) => {
    process.stderr.write(
        `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`
    );
    process.exitCode = 1;
});
