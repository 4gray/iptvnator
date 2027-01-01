import { Injectable, inject } from '@angular/core';
import {
    CatalogTitleMatch,
    normalizeTitleKeys,
    TmdbRecommendation,
} from '@iptvnator/shared/interfaces';
import {
    CatalogTitleLookup,
    CatalogTitleMatchService,
    catalogTitleMatchKey,
    groupTitleMatchesByKey,
    pickTitleMatch,
    type SourceRankOf,
} from './catalog-title-match.service';

/** One TMDB recommendation found in one of the user's other sources */
export interface CrossPortalSimilarItem {
    title: string;
    posterUrl: string | null;
    year: number | null;
    /** The copy to open, see `titleMatchNavigation` */
    match: CatalogTitleMatch;
    /**
     * Every eligible catalog row found for this title (the chosen `match`
     * included), so `visible()` can choose another copy when the parental
     * lock withholds the chosen one or its source does not answer.
     */
    candidates: readonly CatalogTitleMatch[];
}

/** Cards a rail shows at most. */
const VISIBLE_LIMIT = 12;

/**
 * Matches TMDB recommendations against ALL imported Xtream playlists and
 * the finished local copies of Stalker catalogs via one batched
 * `matchTitles` call (DB-worker requests of five titles). It powers the
 * part of the "Similar" rail that opens in the user's other sources.
 * Electron-only: `isAvailable` is false in the PWA and every call resolves
 * to [].
 */
@Injectable({ providedIn: 'root' })
export class CrossPortalSimilarService {
    private readonly titleMatch = inject(CatalogTitleMatchService);

    get isAvailable(): boolean {
        return this.titleMatch.isAvailable;
    }

    async matchRecommendations(
        recommendations: readonly TmdbRecommendation[] | undefined,
        type: 'movie' | 'series',
        options: { excludePlaylistId?: string | null } = {}
    ): Promise<CrossPortalSimilarItem[]> {
        if (!recommendations?.length || !this.isAvailable) {
            return [];
        }

        const matches = await this.titleMatch.matchTitles(
            recommendations.map((recommendation) => recommendation.title),
            { includeStalker: true }
        );
        // Filter before grouping so a title also present in another
        // playlist survives the exclusion of the current one
        const grouped = groupTitleMatchesByKey(
            matches.filter(
                (match) =>
                    match.type === type &&
                    match.playlistId !== options.excludePlaylistId
            )
        );

        const seen = new Set<string>();
        const items: CrossPortalSimilarItem[] = [];
        for (const recommendation of recommendations) {
            const lookup = {
                type,
                titles: [recommendation.title],
                year: recommendation.year,
            };
            const match = pickTitleMatch(lookup, grouped);
            if (!match) {
                continue;
            }
            const dedupeKey = catalogTitleMatchKey(match);
            if (seen.has(dedupeKey)) {
                continue;
            }
            seen.add(dedupeKey);
            items.push({
                title: recommendation.title,
                posterUrl: recommendation.posterUrl,
                year: recommendation.year,
                match,
                candidates: titleMatchCandidates(lookup, grouped),
            });
        }
        return items;
    }

    /**
     * `items` as the parental lock and the state of their sources allow
     * them now, each with the best of its candidates and at most as many as
     * a rail shows. An item is dropped only when no candidate is left (or
     * another item already shows that row). Reactive (see
     * `CatalogTitleMatchService.isWithheld`): call it inside a `computed` so
     * cached rails follow relock, unlock and a source that stops answering.
     */
    visible<T extends CrossPortalSimilarItem>(
        items: readonly T[],
        rankOf?: SourceRankOf
    ): T[] {
        const seen = new Set<string>();
        const visible: T[] = [];
        for (const item of items) {
            if (visible.length >= VISIBLE_LIMIT) {
                break;
            }
            const match = pickTitleMatch(
                {
                    type: item.match.type,
                    titles: [item.title],
                    year: item.year,
                },
                groupTitleMatchesByKey(
                    this.titleMatch.visibleMatches(item.candidates)
                ),
                rankOf
            );
            const key = match ? catalogTitleMatchKey(match) : null;
            if (!match || !key || seen.has(key)) {
                continue;
            }
            seen.add(key);
            visible.push(match === item.match ? item : { ...item, match });
        }
        return visible;
    }
}

/** The grouped rows a lookup's titles resolve to, in grouping order. */
function titleMatchCandidates(
    lookup: CatalogTitleLookup,
    grouped: ReadonlyMap<string, CatalogTitleMatch[]>
): CatalogTitleMatch[] {
    const candidates: CatalogTitleMatch[] = [];
    for (const title of lookup.titles) {
        const key = `${lookup.type}:${normalizeTitleKeys(title).exact}`;
        candidates.push(...(grouped.get(key) ?? []));
    }
    return candidates;
}
