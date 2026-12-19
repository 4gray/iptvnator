import { inject, Injectable } from '@angular/core';
import { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import {
    CatalogTitleMatchService,
    groupTitleMatchesByKey,
    pickTitleMatch,
} from '../catalog-title-match.service';
import { TmdbApiService } from '../tmdb/tmdb-api.service';
import { TmdbEnrichmentService } from '../tmdb/tmdb-enrichment.service';
import { TmdbRuntimeService } from '../tmdb/tmdb-runtime.service';
import type { TmdbMovieDetails, TmdbTvDetails } from '../tmdb/tmdb.types';
import {
    buildExploreSearchResults,
    buildMovieExploreGraph,
    buildPersonExploreGraph,
    buildTvExploreGraph,
    ExploreGraph,
    ExploreNode,
    ExploreNodeKind,
} from './explore-graph';

/** Node key → the catalog row that holds it, for titles the user has. */
export type ExploreAvailability = ReadonlyMap<string, CatalogTitleMatch>;

/**
 * Loads Explore graphs from TMDB (cached on disk by the TMDB clients) and
 * marks which titles the user's own sources hold. Availability needs the
 * Electron catalog matcher; elsewhere every title is simply explorable.
 */
@Injectable({ providedIn: 'root' })
export class ExploreGraphService {
    private readonly tmdb = inject(TmdbEnrichmentService);
    private readonly titleMatch = inject(CatalogTitleMatchService);
    private readonly api = inject(TmdbApiService);
    private readonly runtime = inject(TmdbRuntimeService);

    get tmdbEnabled(): boolean {
        return this.tmdb.isEnabled();
    }

    get canMatchLibrary(): boolean {
        return this.titleMatch.isAvailable;
    }

    async load(
        kind: ExploreNodeKind,
        tmdbId: number,
        limit: number
    ): Promise<ExploreGraph | null> {
        if (kind === 'person') {
            const person = await this.tmdb.getPersonDetails(tmdbId);
            return person ? buildPersonExploreGraph(person, limit) : null;
        }
        const details = await this.tmdb.getDetailsForMatch(kind, tmdbId);
        if (!details) return null;
        return kind === 'movie'
            ? buildMovieExploreGraph(details as TmdbMovieDetails, limit)
            : buildTvExploreGraph(details as TmdbTvDetails, limit);
    }

    /**
     * Titles and people matching what the user typed. One failed endpoint
     * (people, say) does not empty the list.
     */
    async search(query: string): Promise<ExploreNode[]> {
        const term = query.trim();
        if (!this.tmdbEnabled || term.length < 2) return [];
        const language = this.runtime.language();
        const key = this.runtime.apiKey();
        const [movies, series, people] = await Promise.all([
            this.api.searchMovie(term, null, language, key).catch(() => []),
            this.api.searchTv(term, null, language, key).catch(() => []),
            this.api.searchPerson(term, language, key).catch(() => []),
        ]);
        return buildExploreSearchResults(term, movies, series, people);
    }

    /**
     * A details page without a TMDB id hands over its title instead; the
     * usual matcher (search, year check, cache) turns it into an id.
     */
    async resolve(
        kind: 'movie' | 'tv',
        title: string,
        year: number | null
    ): Promise<number | null> {
        const query = { title, year };
        const details =
            kind === 'movie'
                ? await this.tmdb.enrichMovie(query)
                : await this.tmdb.enrichTv(query);
        return details?.id ?? null;
    }

    /** Which title nodes the user's sources hold (people never match). */
    async availability(
        nodes: readonly ExploreNode[]
    ): Promise<ExploreAvailability> {
        const titles = nodes.filter((node) => node.kind !== 'person');
        if (!this.canMatchLibrary || titles.length === 0) return new Map();
        const queries: string[] = [];
        for (const node of titles) {
            queries.push(node.title);
            if (node.originalTitle) queries.push(node.originalTitle);
        }
        const matches = await this.titleMatch.matchTitles(queries);
        const grouped = groupTitleMatchesByKey(
            this.titleMatch.visibleMatches(matches)
        );
        const available = new Map<string, CatalogTitleMatch>();
        for (const node of titles) {
            const match = pickTitleMatch(
                {
                    type: node.kind === 'movie' ? 'movie' : 'series',
                    titles: node.originalTitle
                        ? [node.title, node.originalTitle]
                        : [node.title],
                    year: node.year,
                },
                grouped
            );
            if (match) available.set(node.key, match);
        }
        return available;
    }
}
