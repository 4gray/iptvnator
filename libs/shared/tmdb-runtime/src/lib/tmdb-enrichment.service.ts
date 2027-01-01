import { Injectable, Injector, inject } from '@angular/core';
import { TmdbMetadataClient } from '@iptvnator/shared/tmdb';
import { TmdbMediaType } from '@iptvnator/shared/interfaces';
import type { TmdbMatchService, TmdbMatchIdentity } from './tmdb-match.service';
import { TmdbApiService } from './tmdb-api.service';
import { TmdbCacheService } from './tmdb-cache.service';
import { TmdbIdResolverService } from './tmdb-id-resolver.service';
import { TmdbRuntimeService } from './tmdb-runtime.service';
import { TmdbPersonService } from './tmdb-person.service';
import { TmdbTrendingService } from './tmdb-trending.service';
import { TmdbDiscoverService } from './tmdb-discover.service';
import { DiscoverTitle } from './tmdb-discover';
import {
    TmdbDiscoverFilters,
    TmdbEpisode,
    TmdbPersonDetails,
    TmdbSeasonDetails,
    TmdbTrendingEntry,
    TmdbEnrichmentQuery,
    TmdbMovieDetails,
    TmdbTvDetails,
} from './tmdb.types';

export interface TmdbSelectionQuery extends TmdbEnrichmentQuery {
    matchIdentity?: TmdbMatchIdentity;
}
@Injectable({ providedIn: 'root' })
export class TmdbEnrichmentService extends TmdbMetadataClient {
    private readonly injector = inject(Injector);
    private readonly person = inject(TmdbPersonService);
    private readonly trending = inject(TmdbTrendingService);
    private readonly discover = inject(TmdbDiscoverService);
    constructor() {
        super(
            inject(TmdbRuntimeService),
            inject(TmdbApiService),
            inject(TmdbCacheService),
            inject(TmdbIdResolverService)
        );
    }

    /** Item choices are detail-only; keep their storage service off startup. */
    getMatches(): Promise<TmdbMatchService | null> {
        return import('./tmdb-match.service')
            .then(({ TmdbMatchService }) =>
                this.injector.get(TmdbMatchService, null)
            )
            .catch(() => null);
    }
    override async enrichMovie(
        query: TmdbSelectionQuery
    ): Promise<TmdbMovieDetails | null> {
        if (!this.isEnabled()) return null;
        const matches = query.matchIdentity ? await this.getMatches() : null;
        if (query.matchIdentity && !matches) return null;
        const choice =
            query.matchIdentity && matches?.read(query.matchIdentity);
        if (choice?.mode === 'provider') return null;
        if (choice?.mode !== 'manual') return super.enrichMovie(query);
        return this.getDetailsForMatch('movie', choice.tmdbId).catch(
            () => null
        ) as Promise<TmdbMovieDetails | null>;
    }

    override async enrichTv(
        query: TmdbSelectionQuery
    ): Promise<TmdbTvDetails | null> {
        if (!this.isEnabled()) return null;
        const matches = query.matchIdentity ? await this.getMatches() : null;
        if (query.matchIdentity && !matches) return null;
        const choice =
            query.matchIdentity && matches?.read(query.matchIdentity);
        if (choice?.mode === 'provider') return null;
        if (choice?.mode !== 'manual') return super.enrichTv(query);
        return this.getDetailsForMatch('tv', choice.tmdbId).catch(
            () => null
        ) as Promise<TmdbTvDetails | null>;
    }

    async getSeasonEpisodes(
        tmdbId: number,
        seasonNumber: number
    ): Promise<TmdbEpisode[] | null> {
        return (await this.getSeasonClient()).getSeasonEpisodes(
            tmdbId,
            seasonNumber
        );
    }

    /**
     * Full season payload (overview + episodes) in the app language, using
     * the same cache rows as `getSeasonEpisodes`. Returns `null` when
     * enrichment is off or the request fails.
     */
    async getSeason(
        tmdbId: number,
        seasonNumber: number
    ): Promise<TmdbSeasonDetails | null> {
        return (await this.getSeasonClient()).getSeason(tmdbId, seasonNumber);
    }

    private async getSeasonClient() {
        const { TmdbSeasonService } = await import('./tmdb-season.service');
        return this.injector.get(TmdbSeasonService);
    }

    /** Weekly trending titles (movies + series merged by popularity) */
    async getTrendingWeek(limit?: number): Promise<TmdbTrendingEntry[]> {
        return this.trending.getTrendingWeek(limit);
    }

    /**
     * Person + combined credits; `language` overrides the app language,
     * `rethrow` passes a failed request (not a 404) on instead of null.
     */
    async getPersonDetails(
        personId: number,
        language?: string,
        rethrow = false
    ): Promise<TmdbPersonDetails | null> {
        return this.person.getPersonDetails(personId, language, rethrow);
    }

    /** Popular titles for one facet set (year/genre/country), session-cached */
    async discoverTitles(
        mediaType: TmdbMediaType,
        filters: TmdbDiscoverFilters
    ): Promise<DiscoverTitle[] | null> {
        return this.discover.discoverTitles(mediaType, filters);
    }
}
