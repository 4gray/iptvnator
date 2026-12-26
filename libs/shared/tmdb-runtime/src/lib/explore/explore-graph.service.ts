import { inject, Injectable } from '@angular/core';
import {
    CatalogTitleMatchService,
    groupTitleMatchesByKey,
    pickTitleMatch,
} from '@iptvnator/services/catalog-title-match';
import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import { TmdbApiService } from '../tmdb-api.service';
import { TmdbEnrichmentService } from '../tmdb-enrichment.service';
import { TmdbRuntimeService } from '../tmdb-runtime.service';
import type { TmdbMovieDetails, TmdbTvDetails } from '../tmdb.types';
import {
    buildMovieExploreGraph,
    buildPersonExploreGraph,
    buildTvExploreGraph,
    ExploreGraph,
    ExploreNode,
    ExploreNodeKind,
} from './explore-graph';
import {
    catalogLibraryMatch,
    indexKnownTitles,
    pickKnownTitle,
    type ExploreAvailability,
    type ExploreKnownTitle,
    type ExploreLibraryMatch,
    type ExploreSourceRankOf,
} from './explore-library';
import {
    EXPLORE_SEARCH_MIN_LENGTH,
    mapExploreSearchResults,
} from './explore-search';

/**
 * Loads Explore graphs from TMDB (cached on disk by the TMDB clients),
 * searches TMDB and marks which titles the user has.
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
        // A failed request throws (the retry state); only a 404 is null.
        if (kind === 'person') {
            const person = await this.tmdb.getPersonDetails(
                tmdbId,
                undefined,
                true
            );
            return person ? buildPersonExploreGraph(person, limit) : null;
        }
        const details = await this.tmdb.getDetailsForMatch(
            kind,
            tmdbId,
            undefined,
            true
        );
        if (!details) return null;
        return kind === 'movie'
            ? buildMovieExploreGraph(details as TmdbMovieDetails, limit)
            : buildTvExploreGraph(details as TmdbTvDetails, limit);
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

    /** Titles and people for the search box; empty for a short query. */
    async search(query: string): Promise<ExploreNode[]> {
        const text = query.trim();
        if (!this.tmdbEnabled || text.length < EXPLORE_SEARCH_MIN_LENGTH)
            return [];
        return mapExploreSearchResults(
            await this.api.searchMulti(
                text,
                this.runtime.language(),
                this.runtime.apiKey()
            )
        );
    }

    /** Rows of the imported catalogs that carry a node's title; desktop only. */
    async catalogRows(
        nodes: readonly ExploreNode[]
    ): Promise<CatalogTitleMatch[]> {
        if (!this.canMatchLibrary) return [];
        const queries: string[] = [];
        for (const node of nodes) {
            if (node.kind === 'person') continue;
            queries.push(node.title);
            if (node.originalTitle) queries.push(node.originalTitle);
        }
        return queries.length ? this.titleMatch.matchTitles(queries) : [];
    }

    /**
     * Which title nodes the user has (people never match): rows of the
     * imported Xtream catalogs, then titles known from history and favorites
     * of any source type. `rankOf` moves a title to a copy whose source is
     * more likely to open it. Reactive to the ranking and the parental lock.
     */
    availability(
        nodes: readonly ExploreNode[],
        rows: readonly CatalogTitleMatch[],
        known: readonly ExploreKnownTitle[],
        rankOf: ExploreSourceRankOf
    ): ExploreAvailability {
        const available = new Map<string, ExploreLibraryMatch>();
        const grouped = groupTitleMatchesByKey(
            this.titleMatch.visibleMatches(rows)
        );
        const index = indexKnownTitles(known);
        for (const node of nodes) {
            if (node.kind === 'person') continue;
            const row = pickTitleMatch(
                {
                    type: node.kind === 'movie' ? 'movie' : 'series',
                    titles: node.originalTitle
                        ? [node.title, node.originalTitle]
                        : [node.title],
                    year: node.year,
                },
                grouped,
                rankOf
            );
            const item = pickKnownTitle(node, index, rankOf);
            // The catalog row wins unless its source is in a worse state.
            if (
                item &&
                (!row || (rankOf(item)?.group ?? 0) < (rankOf(row)?.group ?? 0))
            ) {
                available.set(node.key, {
                    sourceType: item.sourceType,
                    playlistId: item.playlistId,
                    playlistName: item.playlistName,
                    catalog: null,
                    knownUid: item.uid,
                });
            } else if (row) {
                available.set(node.key, catalogLibraryMatch(row));
            }
        }
        return available;
    }
}
