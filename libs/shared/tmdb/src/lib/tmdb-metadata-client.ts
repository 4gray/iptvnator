import { loadTmdbMatcher } from './tmdb-matcher-loader';
import { TmdbMediaType } from '@iptvnator/shared/interfaces';
import { TmdbApiClient, isTmdbNotFound } from './tmdb-api-client';
import { TmdbClientCache, TmdbClientRuntime } from './tmdb-client-contracts';
import { trimDetailsForCache } from './tmdb-cache-payload';
import { TMDB_DETAILS_CACHE_TTL_MS, tmdbPosterUrl } from './tmdb-config';

import { TmdbIdResolver } from './tmdb-id-resolver';
import {
    detailsFallbackLanguage,
    fillDetailsFromFallback,
} from './tmdb-language-fallback';
import {
    TmdbDetails,
    TmdbEnrichmentQuery,
    TmdbMovieDetails,
    TmdbPosterRetry,
    TmdbTvDetails,
} from './tmdb.types';

const CLASSIFICATION_UPGRADE_RETRY_MS = 5 * 60 * 1000;
const CLASSIFICATION_RETRY_LIMIT = 300;

export class TmdbMetadataClient {
    private readonly classificationRetryAfter = new Map<string, number>();

    constructor(
        private readonly runtime: TmdbClientRuntime,
        private readonly api: TmdbApiClient,
        private readonly cache: TmdbClientCache,
        private readonly idResolver: TmdbIdResolver,
        private readonly report: (message: string) => void = () => undefined
    ) {}
    isEnabled(): boolean {
        return this.runtime.isEnabled();
    }

    /**
     * Effective TMDB language ("en-US"). Exposed so consumers that cache
     * derived results (e.g. the dashboard recommendations rail) can key
     * them by the language the payloads were localized in.
     */
    language(): string {
        return this.runtime.language();
    }

    async enrichMovie(
        query: TmdbEnrichmentQuery
    ): Promise<TmdbMovieDetails | null> {
        return (await this.enrich('movie', query)) as TmdbMovieDetails | null;
    }

    async enrichTv(query: TmdbEnrichmentQuery): Promise<TmdbTvDetails | null> {
        return (await this.enrich('tv', query)) as TmdbTvDetails | null;
    }

    /**
     * A user-selected identity bypasses title matching, while retaining
     * opt-in and caching. `rethrow` lets a failed request (anything but a 404)
     * reach the caller instead of reading as "no such title".
     */
    async getDetailsForMatch(
        mediaType: TmdbMediaType,
        tmdbId: number,
        posterRetry?: TmdbPosterRetry,
        rethrow = false
    ): Promise<TmdbDetails | null> {
        if (!this.isEnabled() || !Number.isInteger(tmdbId) || tmdbId <= 0)
            return null;
        try {
            return await this.getDetails(mediaType, tmdbId, posterRetry);
        } catch (error) {
            this.report(`TMDB ${mediaType} manual match unavailable.`);
            if (rethrow && !isTmdbNotFound(error)) throw error;
            return null;
        }
    }

    private async enrich(
        mediaType: TmdbMediaType,
        query: TmdbEnrichmentQuery
    ): Promise<TmdbDetails | null> {
        if (!this.isEnabled()) {
            return null;
        }

        try {
            const { parseProviderTmdbId, resolveTmdbSearchDetails } =
                await loadTmdbMatcher();
            const confirmedId = parseProviderTmdbId(query.confirmedTmdbId);
            const providerId = confirmedId ?? parseProviderTmdbId(query.tmdbId);
            let missingId: number | undefined;
            if (providerId !== null) {
                if (
                    await this.idResolver.isKnownBadProviderId(
                        mediaType,
                        providerId
                    )
                ) {
                    missingId = providerId;
                } else {
                    const details = await this.detailsForProviderId(
                        mediaType,
                        providerId,
                        query,
                        confirmedId !== null
                    );
                    if (details || (confirmedId !== null && details === null)) {
                        return details;
                    }
                    if (details === undefined) missingId = providerId;
                }
            }

            return await resolveTmdbSearchDetails(
                this.idResolver,
                mediaType,
                query,
                (id) => this.getDetails(mediaType, id, query),
                isTmdbNotFound,
                missingId
            );
        } catch {
            this.report(`TMDB ${mediaType} enrichment failed.`);
            return null;
        }
    }

    /**
     * Details for a saved ID. A confirmed match bypasses title validation
     * and only falls back to search when a 404 marks that ID as missing.
     *
     * Providers ship broken ids. A dead one used to short-circuit the
     * search and leave the item permanently unenriched; a stale-but-valid
     * one silently rendered another title's plot and cast. Both cases now
     * defer to the (confidence-gated) search — but only on evidence the id
     * is wrong, and only when the search actually produces something, so a
     * localized or stylized title never costs the user their metadata.
     */
    private async detailsForProviderId(
        mediaType: TmdbMediaType,
        providerId: number,
        query: TmdbEnrichmentQuery,
        confirmed: boolean
    ): Promise<TmdbDetails | null | undefined> {
        let details: TmdbDetails | null;
        try {
            details = await this.getDetails(mediaType, providerId, query);
        } catch (error) {
            // Only a 404 proves the id is dead. Auth, rate-limit, 5xx and
            // offline failures are transient — remembering those would
            // disable a perfectly good id until the marker expires.
            if (isTmdbNotFound(error)) {
                await this.idResolver.rememberBadProviderId(
                    mediaType,
                    providerId
                );
                return undefined;
            }

            // Rethrow instead: `enrich` reads a null here as "try the
            // search", and searching during an outage or a rate limit just
            // adds a request that will fail too — or, worse, succeeds and
            // swaps a strong id for a title match. The id stays good for
            // the next attempt.
            throw error;
        }

        if (!details || confirmed) return details;
        const { assessProviderId, resolveTmdbSearchDetails } =
            await loadTmdbMatcher();
        if (assessProviderId(details, query, mediaType) !== 'contradicted')
            return details;

        // The id resolves to a title whose release year contradicts the
        // provider's — the stale-id signature. Let the search try to beat
        // it; keep these details if it cannot.
        //
        // Deliberately NOT remembered: the id exists and may be correct for
        // a DIFFERENT item. The bad-id cache is keyed by id alone and shared
        // across playlists, so recording a per-item mismatch there would
        // deny the direct lookup to every other item that legitimately uses
        // the same id. The search verdict is cached anyway, so the repeat
        // cost is one details fetch.
        //
        // The search is best-effort here: offline, rate-limited or 5xx must
        // fall back to the details we already have, not discard them. Its
        // own gate needs a year, which this branch guarantees we have, so a
        // result that comes back is corroborated rather than merely named
        // alike.
        const searched = await resolveTmdbSearchDetails(
            this.idResolver,
            mediaType,
            query,
            async (id) =>
                id === providerId
                    ? details
                    : this.getDetails(mediaType, id, query),
            isTmdbNotFound
        ).catch(() => null);
        return searched ?? details;
    }

    private async getDetails(
        mediaType: TmdbMediaType,
        tmdbId: number,
        posterRetry?: TmdbPosterRetry
    ): Promise<TmdbDetails | null> {
        const details = await this.fetchDetails(
            mediaType,
            tmdbId,
            this.runtime.language(),
            posterRetry
        );
        if (!details) {
            return details;
        }

        // TMDB language-filters both text and videos: a Russian-only title
        // has an empty overview AND no trailer in en-US. Retry once in the
        // content's original language and fill only the missing fields.
        const fallbackLanguage = detailsFallbackLanguage(
            details,
            this.runtime.language()
        );
        if (!fallbackLanguage) {
            return details;
        }
        // Best-effort: a failing fallback fetch must never cost the
        // already-fetched primary payload (cast, artwork, trailer, ...)
        try {
            const fallback = await this.fetchDetails(
                mediaType,
                tmdbId,
                fallbackLanguage
            );
            return fillDetailsFromFallback(details, fallback);
        } catch {
            this.report('TMDB fallback-language fetch failed.');
            return details;
        }
    }

    private async fetchDetails(
        mediaType: TmdbMediaType,
        tmdbId: number,
        language: string,
        posterRetry?: TmdbPosterRetry
    ): Promise<TmdbDetails | null> {
        const { buildDetailsLookupKey } = await loadTmdbMatcher();
        const lookupKey = buildDetailsLookupKey(tmdbId);

        const cached = await this.cache.get(mediaType, lookupKey, language);
        let legacy: TmdbDetails | null = null;
        if (
            this.cache.isFresh(cached, TMDB_DETAILS_CACHE_TTL_MS) &&
            cached?.payload
        ) {
            try {
                const parsed = JSON.parse(cached.payload) as TmdbDetails;
                const posterUrl = tmdbPosterUrl(parsed?.poster_path);
                const retryPoster = posterUrl
                    ? posterRetry?.failedPosterUrls?.includes(posterUrl)
                    : posterRetry?.retryMissingPoster;
                if (
                    parsed &&
                    typeof parsed === 'object' &&
                    !Array.isArray(parsed) &&
                    !retryPoster
                ) {
                    const field =
                        mediaType === 'movie'
                            ? 'release_dates'
                            : 'content_ratings';
                    // Rows cached before a capability was requested (age
                    // ratings, then the title logo) are upgraded in place.
                    if (
                        [field, 'images'].every((key) =>
                            Object.prototype.hasOwnProperty.call(parsed, key)
                        )
                    )
                        return parsed;
                    legacy = parsed;
                }
            } catch {
                // Corrupt cache row — fall through to a fresh fetch
            }
        }

        const retryKey = JSON.stringify([mediaType, lookupKey, language]);
        if (
            legacy &&
            (this.classificationRetryAfter.get(retryKey) ?? 0) > Date.now()
        ) {
            return legacy;
        }
        this.classificationRetryAfter.delete(retryKey);

        let details: TmdbDetails;
        try {
            details =
                mediaType === 'movie'
                    ? await this.api.getMovieDetails(
                          tmdbId,
                          language,
                          this.runtime.apiKey()
                      )
                    : await this.api.getTvDetails(
                          tmdbId,
                          language,
                          this.runtime.apiKey()
                      );
        } catch (error) {
            // A failed optional capability upgrade must not cost the fresh
            // metadata we already have. Never extend its freshness timestamp.
            if (legacy) {
                this.classificationRetryAfter.set(
                    retryKey,
                    Date.now() + CLASSIFICATION_UPGRADE_RETRY_MS
                );
                if (
                    this.classificationRetryAfter.size >
                    CLASSIFICATION_RETRY_LIMIT
                ) {
                    const oldest = this.classificationRetryAfter
                        .keys()
                        .next().value;
                    if (oldest !== undefined)
                        this.classificationRetryAfter.delete(oldest);
                }
                return legacy;
            }
            throw error;
        }

        await this.cache.set({
            mediaType,
            lookupKey,
            language,
            tmdbId,
            payload: JSON.stringify(
                details === null ? null : trimDetailsForCache(details)
            ),
        });

        return details;
    }
}
