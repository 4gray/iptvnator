import { Injectable, inject } from '@angular/core';
import { DataService, SettingsStore } from '@iptvnator/services';
import { CatalogTitleMatchService } from '@iptvnator/services/catalog-title-match';
import {
    extractYear,
    isStalkerSeriesItem,
    normalizeTitleKeys,
    releaseTagYear,
    titleYearsCompatible,
    type PlaylistMeta,
    type TmdbMediaType,
    type TmdbRecommendation,
} from '@iptvnator/shared/interfaces';
import type { StalkerVodSource } from './models';
import { resolveStalkerArtwork } from './stalker-artwork.utils';
import { StalkerPortalRepairService } from './stalker-portal-repair.service';
import { StalkerSessionService } from './stalker-session.service';
import { searchStalkerCatalogPage } from './stalker-local-search';
import type { StalkerSearchContentType } from './stalker-search-page';
import { processItemUrls } from './stores/utils/stalker-content-mappers';

export interface StalkerSimilarSubject {
    catalog: StalkerSearchContentType;
    id: string;
    mediaType: TmdbMediaType;
    tmdbId?: number;
}

export interface StalkerSimilarMatch {
    recommendation: TmdbRecommendation;
    catalog: StalkerSearchContentType;
    item: StalkerVodSource & { id: string; category_id: string };
}

/** Cards the rail shows at most. */
const MAX_RESULTS = 12;

@Injectable({ providedIn: 'root' })
export class StalkerSimilarService {
    private readonly titleMatch = inject(CatalogTitleMatchService);
    private readonly requestDeps = {
        dataService: inject(DataService),
        stalkerSession: inject(StalkerSessionService),
        portalRepair: inject(StalkerPortalRepairService),
        localCatalog: inject(SettingsStore).stalkerCatalogLab,
    };

    async match(
        playlist: PlaylistMeta,
        subject: StalkerSimilarSubject,
        recommendations: readonly TmdbRecommendation[],
        signal: AbortSignal
    ): Promise<StalkerSimilarMatch[]> {
        const wanted = recommendations.filter(
            (item) => item.tmdbId !== subject.tmdbId && item.title.trim()
        );
        const found = await this.matchLocalCopy(
            playlist,
            subject,
            recommendations,
            wanted
        );
        // shortcut: first page of four title searches; expand only if portal
        // fixtures show that useful matches regularly fall outside that budget.
        const candidates = wanted
            .slice(0, 4)
            .filter((candidate) => !found.has(candidate));
        for (
            let index = 0;
            index < candidates.length && !signal.aborted;
            index += 2
        ) {
            const batch = await Promise.all(
                candidates
                    .slice(index, index + 2)
                    .map((candidate) =>
                        this.matchTitle(playlist, subject, candidate, signal)
                    )
            );
            for (const match of batch) {
                if (match) found.set(match.recommendation, match);
            }
        }
        if (signal.aborted) return [];

        const results: StalkerSimilarMatch[] = [];
        const seen = new Set<string>();
        for (const recommendation of wanted) {
            const match = found.get(recommendation);
            if (!match || results.length >= MAX_RESULTS) continue;
            const key = JSON.stringify([match.catalog, match.item.id]);
            if (seen.has(key)) continue;
            seen.add(key);
            results.push(match);
        }
        return results;
    }

    /**
     * Every recommendation the source's local copy holds, from one database
     * request and none to the portal. Empty without a finished copy, and
     * the portal's own search answers then. The copy often lists one film
     * several times (HD, 4K, another category). Those are copies of the
     * same title, so the first one opens instead of none.
     */
    private async matchLocalCopy(
        playlist: PlaylistMeta,
        subject: StalkerSimilarSubject,
        recommendations: readonly TmdbRecommendation[],
        wanted: readonly TmdbRecommendation[]
    ): Promise<Map<TmdbRecommendation, StalkerSimilarMatch>> {
        const found = new Map<TmdbRecommendation, StalkerSimilarMatch>();
        if (this.requestDeps.localCatalog() !== true) return found;
        // The same titles the cards of the other sources ask for, so the
        // two share one request.
        const matches = await this.titleMatch.matchTitles(
            recommendations.map(({ title }) => title),
            { includeStalker: true }
        );
        const rows = this.titleMatch
            .visibleMatches(matches)
            .filter(({ playlistId }) => playlistId === playlist._id);
        for (const recommendation of wanted) {
            for (const { queryTitle, stalker } of rows) {
                if (!stalker || queryTitle !== recommendation.title) continue;
                const match = toMatch(
                    playlist,
                    subject,
                    recommendation,
                    stalker.section,
                    processItemUrls(
                        stalker.item as StalkerVodSource,
                        playlist.portalUrl ?? ''
                    )
                );
                if (match) {
                    found.set(recommendation, match);
                    break;
                }
            }
        }
        return found;
    }

    private async matchTitle(
        playlist: PlaylistMeta,
        subject: StalkerSimilarSubject,
        recommendation: TmdbRecommendation,
        signal: AbortSignal
    ): Promise<StalkerSimilarMatch | null> {
        if (!normalizeTitleKeys(recommendation.title).exact) return null;
        const catalogs: StalkerSearchContentType[] =
            subject.mediaType === 'tv' ? ['series', 'vod'] : ['vod'];
        const matches = new Map<string, StalkerSimilarMatch>();
        for (const catalog of catalogs) {
            if (signal.aborted) return null;
            const rows = await this.search(
                playlist,
                catalog,
                recommendation.title
            );
            for (const row of rows) {
                const match = toMatch(
                    playlist,
                    subject,
                    recommendation,
                    catalog,
                    row
                );
                if (match) {
                    const { id, category_id } = match.item;
                    matches.set(
                        JSON.stringify([catalog, id, category_id]),
                        match
                    );
                }
            }
        }
        return matches.size === 1
            ? (matches.values().next().value ?? null)
            : null;
    }

    private async search(
        playlist: PlaylistMeta,
        catalog: StalkerSearchContentType,
        title: string
    ): Promise<StalkerVodSource[]> {
        try {
            const { rawItems } = await searchStalkerCatalogPage(
                this.requestDeps,
                playlist,
                catalog,
                title,
                1,
                { silent: true }
            );
            return rawItems;
        } catch {
            return [];
        }
    }
}

/** The row as a card, or null when it is another title or cannot open. */
function toMatch(
    playlist: PlaylistMeta,
    subject: StalkerSimilarSubject,
    recommendation: TmdbRecommendation,
    catalog: StalkerSearchContentType,
    row: StalkerVodSource
): StalkerSimilarMatch | null {
    if (!row || typeof row !== 'object') return null;
    const isSeries = catalog === 'series' || isStalkerSeriesItem(row);
    if (isSeries !== (subject.mediaType === 'tv')) return null;
    const id =
        providerKey(row.id) ||
        providerKey(row.stream_id) ||
        providerKey(row.series_id) ||
        providerKey(row.movie_id);
    const categoryId = providerKey(row.category_id);
    if (
        !id ||
        !categoryId ||
        categoryId === '*' ||
        (catalog === subject.catalog && id === subject.id) ||
        !matchesTitle(
            row,
            normalizeTitleKeys(recommendation.title).exact,
            recommendation.year
        )
    ) {
        return null;
    }
    const poster = resolveStalkerArtwork(
        playlist.portalUrl ?? '',
        row.info?.movie_image,
        row.cover,
        row.screenshot_uri,
        row.logo
    );
    return {
        recommendation,
        catalog,
        item: {
            ...row,
            id,
            category_id: categoryId,
            ...(poster ? { info: { ...row.info, movie_image: poster } } : {}),
        },
    };
}

function providerKey(value: unknown): string {
    return typeof value === 'string' || typeof value === 'number'
        ? String(value).trim()
        : '';
}

function matchesTitle(
    row: StalkerVodSource,
    wanted: string,
    year: number | null
): boolean {
    const releaseYear =
        extractYear(providerKey(row.info?.releasedate)) ??
        extractYear(providerKey(row.releasedate)) ??
        extractYear(providerKey(row.year));
    if (!titleYearsCompatible(year, releaseYear)) return false;

    let matches = false;
    for (const title of [
        row.name,
        row.o_name,
        row.title,
        row.info?.name,
        row.info?.o_name,
    ]) {
        if (typeof title !== 'string') continue;
        const keys = normalizeTitleKeys(title);
        const exact = wanted === keys.exact;
        const baseOnly = !exact && wanted === keys.base;
        matches ||= exact || baseOnly;
        if (releaseYear !== null || year === null) continue;

        const tag = releaseTagYear(title);
        // A bare trailing year can be part of the name; only use it when
        // stripping it made the title match. Bracketed tags apply across aliases.
        if (tag === keys.trailingYear && !baseOnly) continue;
        if (!titleYearsCompatible(year, tag)) return false;
    }
    return matches;
}
