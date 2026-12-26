/**
 * TMDB metadata cache IPC event handlers
 * Persists TMDB API responses so detail-view enrichment stays offline-fast
 */

import type {
    CatalogTitleMatchOptions,
    TmdbCacheEntry,
    TmdbCacheMediaType,
    TmdbMovieGenres,
} from '@iptvnator/shared/interfaces';
import { handleBridgeWorkerRequest } from './worker-events.utils';

handleBridgeWorkerRequest(
    'DB_GET_TMDB_METADATA',
    (mediaType: TmdbCacheMediaType, lookupKey: string, language: string) => ({
        mediaType,
        lookupKey,
        language,
    })
);

handleBridgeWorkerRequest('DB_SET_TMDB_METADATA', (entry: TmdbCacheEntry) => ({
    entry,
}));

handleBridgeWorkerRequest('DB_GET_TMDB_CACHE_STATS', () => ({}));

handleBridgeWorkerRequest('DB_CLEAR_TMDB_METADATA', () => ({}));

handleBridgeWorkerRequest(
    'DB_GET_XTREAM_MOVIE_GENRES',
    (playlistId: string) => ({ playlistId })
);

handleBridgeWorkerRequest(
    'DB_SAVE_TMDB_MOVIE_GENRES',
    (entries: readonly TmdbMovieGenres[]) => ({ entries })
);

handleBridgeWorkerRequest(
    'DB_MATCH_TITLES',
    (titles: string[], options?: CatalogTitleMatchOptions) => ({
        titles,
        options,
    })
);
