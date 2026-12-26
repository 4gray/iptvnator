import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { __databaseConnectionTestHooks } from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';
import {
    getXtreamMovieGenres,
    saveTmdbMovieGenres,
} from './movie-genres.operations';
import { clearTmdbMetadata } from './tmdb.operations';

const NOW = Date.parse('2026-12-01T00:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

describe('movie genres from TMDB', () => {
    let sqlite: Database.Database;
    let db: AppDatabase;

    beforeEach(() => {
        sqlite = new Database(':memory:');
        __databaseConnectionTestHooks.createTables(sqlite);
        sqlite.exec(`
            INSERT INTO playlists (id, name, type)
            VALUES ('p', 'Synthetic', 'xtream'), ('q', 'Other', 'xtream');
            INSERT INTO categories (id, playlist_id, name, type, xtream_id)
            VALUES (1, 'p', 'Movies', 'movies', 201),
                   (2, 'q', 'Movies', 'movies', 201);
        `);
        db = drizzle(sqlite, { schema }) as unknown as AppDatabase;
    });
    afterEach(() => sqlite.close());

    function movie(
        categoryId: number,
        xtreamId: number,
        providerTmdbId: number | null,
        genre: string | null = null
    ) {
        sqlite
            .prepare(
                `INSERT INTO content
                    (category_id, title, xtream_id, type, provider_tmdb_id, genre)
                 VALUES (?, ?, ?, 'movie', ?, ?)`
            )
            .run(
                categoryId,
                `Synthetic Film ${xtreamId}`,
                xtreamId,
                providerTmdbId,
                genre
            );
    }

    it('reads the ids of movies without a genre and what TMDB said about them', () => {
        movie(1, 10, 603);
        movie(1, 11, 604);
        movie(1, 12, 0);
        movie(1, 13, 605, 'Drama');
        movie(2, 20, 700);
        saveTmdbMovieGenres(
            db,
            [
                [603, [28, 878]],
                [605, [18]],
                [700, [35]],
            ],
            NOW
        );

        expect(getXtreamMovieGenres(db, 'p', NOW)).toEqual({
            movies: [
                [10, 603],
                [11, 604],
            ],
            genres: [[603, [28, 878]]],
            needsRefresh: false,
        });
    });

    it('tells a source saved before the ids were stored', () => {
        movie(1, 10, null);
        expect(getXtreamMovieGenres(db, 'p', NOW)).toEqual({
            movies: [],
            genres: [],
            needsRefresh: true,
        });
    });

    it('takes a newer answer, and asks again after six months', () => {
        movie(1, 10, 603);
        saveTmdbMovieGenres(db, [[603, []]], NOW);
        saveTmdbMovieGenres(db, [[603, [18]]], NOW + DAY);

        const read = (now: number) => getXtreamMovieGenres(db, 'p', now).genres;
        expect(read(NOW + 180 * DAY)).toEqual([[603, [18]]]);
        expect(read(NOW + 182 * DAY)).toEqual([]);
    });

    it('forgets the genres when the TMDB cache is cleared', async () => {
        movie(1, 10, 603);
        saveTmdbMovieGenres(db, [[603, [18]]], NOW);
        await clearTmdbMetadata(db);
        expect(getXtreamMovieGenres(db, 'p', NOW).genres).toEqual([]);
    });
});
