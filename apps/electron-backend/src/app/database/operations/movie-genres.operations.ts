import { and, eq, gt, gte, lt, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type {
    TmdbMovieGenres,
    XtreamMovieGenresRead,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { unlockedCategoryCondition } from '../parental-lock-state';

/**
 * Movie genres of the lab `movieGenres`: rows of the TMDB cache table under
 * their own key, so "Clear TMDB cache" removes them too. Genre ids carry no
 * language, hence the empty one.
 */
const GENRES_KEY_PREFIX = 'genres:';
/** First text after every `genres:…` key; bounds the index range read. */
const GENRES_KEY_END = 'genres;';
/** TMDB's terms allow keeping its data for six months at most. */
const GENRES_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;
const ROWS_PER_STATEMENT = 500;

/**
 * What is known about the genres of one source's movies: the TMDB id of
 * every movie the provider lists without a genre, and the genres TMDB
 * already gave for them.
 */
export function getXtreamMovieGenres(
    db: AppDatabase,
    playlistId: string,
    now = Date.now()
): XtreamMovieGenresRead {
    const ofSource = and(
        eq(schema.content.categoryId, schema.categories.id),
        eq(schema.categories.playlistId, playlistId),
        eq(schema.content.type, 'movie'),
        unlockedCategoryCondition()
    );
    const movies = db
        .select({
            xtreamId: schema.content.xtreamId,
            tmdbId: schema.content.providerTmdbId,
        })
        .from(schema.categories)
        .crossJoin(schema.content)
        .where(
            and(
                ofSource,
                gt(schema.content.providerTmdbId, 0),
                sql`${schema.content.genre} IS NULL`
            )
        )
        .all()
        .map(({ xtreamId, tmdbId }): [number, number] => [
            xtreamId,
            Number(tmdbId),
        ]);
    // A list saved before the ids were stored has them after one refresh.
    const unread = db
        .select({ id: schema.content.id })
        .from(schema.categories)
        .crossJoin(schema.content)
        .where(and(ofSource, sql`${schema.content.providerTmdbId} IS NULL`))
        .limit(1)
        .get();

    const wanted = new Set(movies.map(([, tmdbId]) => tmdbId));
    const genres = wanted.size ? readGenres(db, wanted, now) : [];
    return { movies, genres, needsRefresh: unread !== undefined };
}

function readGenres(
    db: AppDatabase,
    wanted: ReadonlySet<number>,
    now: number
): TmdbMovieGenres[] {
    return db
        .select({
            tmdbId: schema.tmdbMetadata.tmdbId,
            payload: schema.tmdbMetadata.payload,
        })
        .from(schema.tmdbMetadata)
        .where(
            and(
                eq(schema.tmdbMetadata.mediaType, 'movie'),
                gte(schema.tmdbMetadata.lookupKey, GENRES_KEY_PREFIX),
                lt(schema.tmdbMetadata.lookupKey, GENRES_KEY_END),
                gte(
                    schema.tmdbMetadata.fetchedAt,
                    new Date(now - GENRES_MAX_AGE_MS).toISOString()
                )
            )
        )
        .all()
        .filter(({ tmdbId }) => tmdbId !== null && wanted.has(tmdbId))
        .map(({ tmdbId, payload }) => [Number(tmdbId), genreIds(payload)]);
}

function genreIds(payload: string | null): number[] {
    try {
        const ids: unknown = JSON.parse(payload ?? '[]');
        return Array.isArray(ids) ? ids.filter(Number.isInteger) : [];
    } catch {
        return [];
    }
}

/** Keeps what TMDB answered; an empty list means it names no genre. */
export function saveTmdbMovieGenres(
    db: AppDatabase,
    entries: readonly TmdbMovieGenres[],
    now = Date.now()
): { success: boolean } {
    const fetchedAt = new Date(now).toISOString();
    db.transaction((tx) => {
        for (
            let start = 0;
            start < entries.length;
            start += ROWS_PER_STATEMENT
        ) {
            tx.insert(schema.tmdbMetadata)
                .values(
                    entries
                        .slice(start, start + ROWS_PER_STATEMENT)
                        .map(([tmdbId, ids]) => ({
                            mediaType: 'movie' as const,
                            lookupKey: `${GENRES_KEY_PREFIX}${tmdbId}`,
                            language: '',
                            tmdbId,
                            payload: JSON.stringify(ids),
                            fetchedAt,
                        }))
                )
                .onConflictDoUpdate({
                    target: [
                        schema.tmdbMetadata.mediaType,
                        schema.tmdbMetadata.lookupKey,
                        schema.tmdbMetadata.language,
                    ],
                    set: {
                        payload: sql`excluded.payload`,
                        fetchedAt,
                    },
                })
                .run();
        }
    });
    return { success: true };
}
