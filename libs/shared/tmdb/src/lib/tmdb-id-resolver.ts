import { loadTmdbMatcher } from './tmdb-matcher-loader';
import { TmdbMediaType } from '@iptvnator/shared/interfaces';
import { TmdbApiClient } from './tmdb-api-client';
import { TmdbClientCache, TmdbClientRuntime } from './tmdb-client-contracts';
import { TMDB_NEGATIVE_MATCH_CACHE_TTL_MS } from './tmdb-config';
import { TmdbEnrichmentQuery } from './tmdb.types';

/**
 * "This id is wrong" verdicts are about the provider's data, not about a
 * translation, so they are cached under one language-independent row.
 */
const BAD_ID_CACHE_LANGUAGE = 'any';

/**
 * Resolves a provider item to a TMDB id: the confidence-gated title search
 * plus the negative cache for provider-supplied ids we have proven wrong.
 * Extracted from the enrichment orchestrator so both concerns stay
 * testable and the facade keeps its size in check.
 */
export class TmdbIdResolver {
    constructor(
        private readonly runtime: TmdbClientRuntime,
        private readonly api: TmdbApiClient,
        private readonly cache: TmdbClientCache
    ) {}

    /**
     * Resolve a title/year to a TMDB id via /search with the confidence
     * gate. Every attempted variant is cached under its own key — hits for
     * 30 days, misses for 7 — because a verdict belongs to the search that
     * produced it, not to the item that asked: two items sharing an
     * original title but not a display title walk different variant lists,
     * and a row keyed on the first variant alone would hand the second item
     * the first one's answer, or its cached miss.
     */
    async resolveBySearch(
        mediaType: TmdbMediaType,
        query: TmdbEnrichmentQuery,
        missingIds?: readonly number[]
    ): Promise<number | null> {
        const { resolveTmdbTitle } = await import('./tmdb-title-lookup');
        return resolveTmdbTitle(
            {
                runtime: this.runtime,
                api: this.api,
                cache: this.cache,
                isRemoved: (id) => this.isKnownBadProviderId(mediaType, id),
            },
            mediaType,
            query,
            missingIds
        );
    }

    /**
     * True when this id is known NOT TO EXIST on TMDB. Without this a dead
     * id costs one wasted 404 on every single detail open, forever —
     * failed detail fetches cache nothing.
     *
     * The verdict is deliberately about the ID, not about the item that
     * supplied it: the row is keyed by id alone and shared across
     * playlists, so only "TMDB returned 404 for this id" may be recorded
     * here. A per-item mismatch is never cached — see
     * `TmdbEnrichmentService.detailsForProviderId`.
     */
    async isKnownBadProviderId(
        mediaType: TmdbMediaType,
        tmdbId: number
    ): Promise<boolean> {
        const { buildBadProviderIdLookupKey } = await loadTmdbMatcher();
        const cached = await this.cache.get(
            mediaType,
            buildBadProviderIdLookupKey(tmdbId),
            BAD_ID_CACHE_LANGUAGE
        );
        return (
            cached?.tmdbId === null &&
            this.cache.isFresh(cached, TMDB_NEGATIVE_MATCH_CACHE_TTL_MS)
        );
    }

    async rememberBadProviderId(
        mediaType: TmdbMediaType,
        tmdbId: number
    ): Promise<void> {
        const { buildBadProviderIdLookupKey } = await loadTmdbMatcher();
        await this.cache.set({
            mediaType,
            lookupKey: buildBadProviderIdLookupKey(tmdbId),
            language: BAD_ID_CACHE_LANGUAGE,
            tmdbId: null,
            payload: null,
        });
    }
}
