import { computed, Injectable, inject, signal } from '@angular/core';
import { ParentalLockService } from '@iptvnator/services';
import { CatalogTitleMatchService } from '@iptvnator/services/catalog-title-match';
import { SourceChoiceService } from '@iptvnator/portal/shared/data-access';
import {
    TmdbEnrichmentService,
    type TmdbMatchChoice,
    type TmdbMatchIdentity,
    type TmdbMatchService,
} from '@iptvnator/shared/tmdb-runtime';
import {
    CatalogTitleMatch,
    normalizeTitleKeys,
} from '@iptvnator/shared/interfaces';
import { DashboardDataService } from './dashboard-data.service';
import {
    DashboardTmdbLookupItem,
    buildDashboardTmdbAttempts,
    dashboardTmdbLookupKey,
} from './dashboard-tmdb-lookup.util';
import {
    DashboardTmdbMatchItem,
    dashboardTmdbChoiceToken,
    dashboardTmdbMatchIdentity,
    dashboardTmdbMatchToken,
    resolveDashboardTmdbDetails,
} from './dashboard-tmdb-match.util';
import { RecommendationMatchCache } from './dashboard-recommendation-match-cache';
import {
    ExclusionIndex,
    RecommendationCandidate,
    buildLoadKey,
    buildRecommendationItems,
    isExcludedCandidate,
    toCandidates,
    trustedReleaseYear,
} from './dashboard-recommendations.util';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('DashboardData');

interface LoadedRecommendations {
    candidates: readonly RecommendationCandidate[];
    matches: readonly CatalogTitleMatch[];
}

const EMPTY_LOAD: LoadedRecommendations = { candidates: [], matches: [] };

interface RecommendationSeed {
    item: DashboardTmdbMatchItem;
    identities: (TmdbMatchIdentity | null)[];
    matchToken: string;
    choice: TmdbMatchChoice | null | undefined;
}

interface SeedRecommendations {
    resolved: boolean;
    /** The viewer chose the provider's data: no TMDB, and no verdict on TMDB */
    skipped?: true;
    seedTitle: string;
    entries: RecommendationCandidate[];
}

/**
 * Fewer confident matches than this hides the rail entirely — a rail of
 * two cards reads worse than no rail.
 */
const MIN_RECOMMENDATION_MATCHES = 5;
const MAX_SEEDS = 3;
const MAX_ITEMS = 18;

/**
 * "Because you watched" dashboard rail data. TMDB has no account-free
 * "recommendations for you" endpoint, so the rail is seeded from the
 * user's most recently watched movies/series: each seed resolves through
 * the enrichment facade (items whose detail view was opened come straight
 * from the SQLite cache, where `recommendations` ride along with every
 * details payload), the per-seed lists are interleaved and deduplicated,
 * already watched/favorited titles are dropped, and ONE batched
 * `matchTitles` call keeps only titles that exist in an imported library.
 *
 * Requires the TMDB opt-in and the Electron DB worker — hidden in the PWA.
 * A load is keyed by the seed set AND the watched/favorited exclusion set,
 * so watching something new re-seeds the rail and favoriting a recommended
 * title removes it on the next dashboard visit; failed loads (TMDB
 * unreachable) do not latch and retry instead. A load requested while one
 * is in flight is queued and re-run afterwards, so a mid-flight history
 * change cannot strand a stale rail.
 */
@Injectable({ providedIn: 'root' })
export class DashboardRecommendationsService {
    private readonly enrichment = inject(TmdbEnrichmentService);
    private readonly titleMatch = inject(CatalogTitleMatchService);
    private readonly parentalLock = inject(ParentalLockService);
    private readonly matchCache = new RecommendationMatchCache();
    private readonly data = inject(DashboardDataService);
    /** A title that only a source that does not answer holds is left out. */
    private readonly rankOf = inject(SourceChoiceService).rankOf();

    /** The last load's candidates and ALL their catalog matches. */
    private readonly loaded = signal<LoadedRecommendations>(EMPTY_LOAD);
    /**
     * Every seed of the last load, most recent first. `seedTitles` keeps
     * those that contribute a card NOW: a relock can hide some cards and let
     * another seed's recommendations fill their places.
     */
    private readonly seedOrder = signal<readonly string[]>([]);
    /**
     * The cards, built on READ from the matches the parental lock does not
     * withhold: a relock hides a card matched while unlocked, and a title
     * that also exists in an unlocked portal stays on the rail through that
     * copy. Under the match threshold the rail hides, as it does on load.
     */
    readonly items = computed(() => {
        const { candidates, matches } = this.loaded();
        const visible = buildRecommendationItems(
            candidates,
            this.titleMatch.visibleMatches(matches),
            MAX_ITEMS,
            this.rankOf
        );
        return visible.length < MIN_RECOMMENDATION_MATCHES ? [] : visible;
    });
    /** Seeds that contributed at least one visible card, most recent first */
    readonly seedTitles = computed(() => {
        const contributed = new Set(this.items().map((item) => item.seedTitle));
        return this.seedOrder().filter((title) => contributed.has(title));
    });
    /** Every copy the cards were chosen from, for the source checks. */
    readonly candidates = computed(() => this.loaded().matches);
    readonly loading = signal(false);

    private loadedKey: string | null = null;
    private rerunQueued = false;
    /** Loaded on the first TMDB request, before keying or deduplicating seeds. */
    private matches: TmdbMatchService | null = null;

    get isAvailable(): boolean {
        return this.enrichment.isEnabled() && this.titleMatch.isAvailable;
    }

    async load(): Promise<void> {
        if (!this.isAvailable) {
            return;
        }
        this.matches ??= (await this.enrichment.getMatches?.()) ?? null;
        if (this.loading()) {
            // Re-run after the active load settles — its result may be for
            // a seed/exclusion set that just went stale.
            this.rerunQueued = true;
            return;
        }
        const seeds = this.selectSeeds();
        if (seeds.length === 0) {
            // The service outlives the dashboard (root-provided), so a
            // cleared watch history must clear the rail too.
            this.loaded.set(EMPTY_LOAD);
            this.seedOrder.set([]);
            this.loadedKey = null;
            return;
        }
        const excluded = this.buildExclusionIndex();
        // The language is part of the identity: TMDB payloads (and thus
        // card titles) are localized, so a language change must reload —
        // the service outlives the dashboard and would otherwise keep
        // titles in the previous language all session.
        // So is each seed's TMDB match choice: re-matching a title in its
        // detail view must change what it recommends.
        const loadKey = `${this.enrichment.language()}//${buildLoadKey(
            seeds.map(({ item }) => item),
            excluded,
            this.catalogKey()
        )}//${seeds
            .map(({ identities, matchToken }) =>
                JSON.stringify([identities, matchToken])
            )
            .join(',')}`;
        if (loadKey === this.loadedKey) {
            return;
        }

        this.loading.set(true);
        try {
            const perSeed = await Promise.all(
                seeds.map((seed) => this.recommendationsForSeed(seed))
            );
            // No seed resolved: TMDB is likely unreachable or every lookup
            // missed. Do NOT latch — the next dashboard visit retries —
            // and do NOT blank the rail either: a failed refresh is not a
            // verdict that there is nothing to recommend, and removing
            // still-valid cards is the worse answer for an offline user.
            // Only the cards the user has meanwhile watched or favorited
            // are dropped, since those the failure cannot excuse.
            // A seed the viewer took off TMDB says nothing about TMDB.
            const answered = perSeed.filter((seed) => !seed.skipped);
            if (
                answered.length > 0 &&
                !answered.some((seed) => seed.resolved)
            ) {
                this.dropExcludedCards(excluded);
            } else {
                const candidates = this.mergeCandidates(
                    perSeed.map((seed) => seed.entries),
                    excluded
                );
                const load = await this.attachMatches(candidates);
                const matched = buildRecommendationItems(
                    load.candidates,
                    load.matches,
                    MAX_ITEMS
                );
                if (matched.length >= MIN_RECOMMENDATION_MATCHES) {
                    this.loaded.set(load);
                    this.seedOrder.set(perSeed.map((seed) => seed.seedTitle));
                    // Latch only once EVERY seed answered. A seed that did
                    // not resolve may have failed transiently, and latching
                    // on its behalf would drop its recommendations for the
                    // rest of the session. A seed that simply has no TMDB
                    // match never resolves either, so this rail re-runs on
                    // each visit for that user — bounded work, since the
                    // enrichment misses are cached and an unchanged title
                    // list takes its matches from `matchCache`.
                    this.loadedKey = answered.every((seed) => seed.resolved)
                        ? loadKey
                        : null;
                } else {
                    // Below the threshold the rail is hidden — and NOT
                    // latched: an empty match result is indistinguishable
                    // from a transient worker failure at this layer
                    // (matchTitles maps failures to []), and an empty one is
                    // never kept in `matchCache`, so the retry asks again.
                    // Mirrors the trending rail's retry-on-empty semantics.
                    // The PREVIOUS key must reset too: it described the
                    // rail that was just cleared, and returning to those
                    // exact inputs (say, un-favoriting again) would
                    // otherwise hit the equality guard and stay empty.
                    this.loaded.set(EMPTY_LOAD);
                    this.seedOrder.set([]);
                    this.loadedKey = null;
                }
            }
        } catch (error) {
            logger.warn('Dashboard recommendations load failed:', error);
        } finally {
            this.loading.set(false);
        }

        if (this.rerunQueued) {
            this.rerunQueued = false;
            await this.load();
        }
    }

    /**
     * Re-filter the cards already on screen against a freshly built
     * exclusion index, used when a refresh could not reach TMDB. Keeps
     * the rail useful offline while making sure a title the user watched
     * or favorited since the last successful load cannot linger. Falling
     * under the match threshold hides the rail, as everywhere else.
     */
    private dropExcludedCards(excluded: ExclusionIndex): void {
        const { candidates, matches } = this.loaded();
        // A card whose playlist is gone would navigate to a dead route,
        // and the failed refresh is no excuse for keeping it — this is
        // the only path that can reach a deleted playlist without the
        // catalog key rebuilding the rail from scratch.
        const livePlaylists = new Set(
            this.data.playlists().map((playlist) => playlist._id)
        );
        const keptCandidates: RecommendationCandidate[] = [];
        for (const candidate of candidates) {
            if (isExcludedCandidate(candidate, excluded)) {
                continue;
            }
            // Cached contributors may be absent from the deduplicated seed list.
            const contributors = candidate.contributors.filter(
                ({ identity, matchToken }) =>
                    dashboardTmdbMatchToken(this.matches, identity) ===
                    matchToken
            );
            if (contributors.length > 0) {
                keptCandidates.push(
                    contributors.length === candidate.contributors.length
                        ? candidate
                        : { ...candidate, contributors }
                );
            }
        }
        const kept: LoadedRecommendations = {
            candidates: keptCandidates,
            matches: matches.filter((match) =>
                livePlaylists.has(match.playlistId)
            ),
        };
        if (
            kept.candidates.length === candidates.length &&
            kept.candidates.every(
                (candidate, i) => candidate === candidates[i]
            ) &&
            kept.matches.length === matches.length
        ) {
            return;
        }

        // What is on screen is no longer the result of any completed
        // load, so the saved key must stop describing it — otherwise
        // restoring those exact inputs (un-favoriting the title again)
        // would hit the equality guard and leave the rail as it is now.
        this.loadedKey = null;

        const cards = buildRecommendationItems(
            kept.candidates,
            kept.matches,
            MAX_ITEMS
        );
        if (cards.length < MIN_RECOMMENDATION_MATCHES) {
            this.loaded.set(EMPTY_LOAD);
            this.seedOrder.set([]);
            return;
        }

        this.loaded.set(kept);
    }

    /**
     * Identity of the imported-playlist set. Included in the load key so
     * importing or deleting a playlist re-runs the catalog matching —
     * without it a deleted playlist would leave cards linking nowhere and
     * a new import would stay invisible until the seeds changed. A
     * refreshed playlist keeps its id and is NOT detected (parity with
     * the trending rail).
     */
    private catalogKey(): string {
        return this.data
            .playlists()
            .map((playlist) => playlist._id)
            .sort()
            .join(',');
    }

    /** Most recent distinct TMDB lookups and all activity rows behind them. */
    private selectSeeds(): RecommendationSeed[] {
        const seeds = new Map<string, RecommendationSeed>();
        for (const item of this.data.globalRecentVodItems()) {
            const position =
                item.source === 'xtream' && item.type === 'series'
                    ? this.data.getPlaybackPositionForItem(item)
                    : null;
            const identity = dashboardTmdbMatchIdentity(item, position);
            const choice = identity && this.matches?.read(identity);
            const matchToken = identity
                ? dashboardTmdbChoiceToken(choice, identity.mediaType)
                : '';
            if (
                matchToken === 'provider' ||
                (!matchToken && buildDashboardTmdbAttempts(item).length === 0)
            ) {
                continue;
            }
            const key = JSON.stringify([
                dashboardTmdbLookupKey(item),
                matchToken,
            ]);
            const seed = seeds.get(key);
            if (seed) {
                seed.identities.push(identity);
            } else if (seeds.size < MAX_SEEDS) {
                seeds.set(key, {
                    item,
                    identities: [identity],
                    matchToken,
                    choice,
                });
            }
        }
        return [...seeds.values()];
    }

    private async recommendationsForSeed({
        item,
        identities,
        matchToken,
        choice,
    }: RecommendationSeed): Promise<SeedRecommendations> {
        const resolved = await resolveDashboardTmdbDetails(
            this.enrichment,
            item,
            this.matches,
            identities[0],
            choice
        );
        if (!resolved) {
            return {
                resolved: false,
                seedTitle: item.title,
                entries: [],
            };
        }
        const { attempt, details } = resolved;
        if (!details) {
            return {
                resolved: true,
                skipped: true,
                seedTitle: attempt.title,
                entries: [],
            };
        }
        return {
            resolved: true,
            seedTitle: attempt.title,
            entries: toCandidates(
                details.recommendations?.results ?? [],
                attempt.mediaType,
                attempt.title,
                identities,
                matchToken
            ),
        };
    }

    /**
     * Round-robin across the per-seed lists so one seed cannot crowd out
     * the others, dropping duplicates and anything the user has already
     * watched or favorited.
     */
    private mergeCandidates(
        lists: readonly RecommendationCandidate[][],
        excluded: ExclusionIndex
    ): RecommendationCandidate[] {
        const merged = new Map<string, RecommendationCandidate>();
        const longest = Math.max(0, ...lists.map((list) => list.length));
        for (let i = 0; i < longest; i++) {
            for (const list of lists) {
                const entry = list[i];
                if (!entry) {
                    continue;
                }
                // Deduplicated by TMDB identity only. Same-titled
                // remakes ("Dune" 1984 and 2021) are DIFFERENT films and
                // must both reach the catalog matching — collapsing them
                // here would let whichever arrived first fail the year
                // gate on behalf of the one the library actually holds.
                // Two candidates that end up on the same catalog row are
                // collapsed after matching instead.
                const idKey = `${entry.mediaType}:${entry.tmdbId}`;
                if (isExcludedCandidate(entry, excluded)) {
                    continue;
                }
                const existing = merged.get(idKey);
                merged.set(
                    idKey,
                    existing
                        ? {
                              ...existing,
                              contributors: [
                                  ...existing.contributors,
                                  ...entry.contributors,
                              ],
                          }
                        : entry
                );
            }
        }
        return [...merged.values()];
    }

    /**
     * What the user has already watched or favorited, keyed the way a
     * recommendation will be looked up.
     *
     * An activity row is indexed under more than its display title,
     * because two things about it can disagree with TMDB:
     *
     * - its TYPE is a routing verdict, not a media type. A Stalker
     *   embedded-VOD series routes into the VOD section and is stored as
     *   `'movie'`, while TMDB knows it as a show — so the show's
     *   recommendation would look up `series:` and sail past a
     *   `movie:`-only entry. The lookup builder already resolves the
     *   media type the detail view enriched under; that verdict is
     *   indexed alongside the routing one.
     * - its TITLE may be the original-language one (`info.o_name`) while
     *   the app requests TMDB in another language, so the candidate
     *   carries a translated title and no shared key.
     *
     * Only the PRIMARY attempt is indexed. The builder's second attempt
     * is a fallback guess for rows that state nothing, and indexing it
     * would let a watched film exclude the same-named show.
     */
    private buildExclusionIndex(): ExclusionIndex {
        const exact = new Map<string, (number | null)[]>();
        const baseYears = new Map<string, number[]>();

        const addTitle = (
            type: 'movie' | 'series',
            title: string | undefined,
            year: number | null
        ): void => {
            const keys = normalizeTitleKeys(title);
            if (!keys.exact) {
                return;
            }
            const exactKey = `${type}:${keys.exact}`;
            exact.set(exactKey, [...(exact.get(exactKey) ?? []), year]);
            // Providers routinely store titles with a trailing release
            // year ("Inception 2010") whose exact key can never equal the
            // canonical TMDB title. Record the base + year so the merge
            // can exclude the canonical form when the years agree.
            if (keys.trailingYear !== null) {
                const baseKey = `${type}:${keys.base}`;
                baseYears.set(baseKey, [
                    ...(baseYears.get(baseKey) ?? []),
                    keys.trailingYear,
                ]);
            }
        };

        const add = (item: DashboardTmdbLookupItem): void => {
            if (item.type !== 'movie' && item.type !== 'series') {
                return;
            }
            // Only a year the row STATES in a metadata field gates the
            // exact tier, so a watched 1954 "Godzilla" cannot exclude the
            // 2014 one — while "Blade Runner 2049", whose year is part of
            // the name, still excludes itself. `null` keeps the
            // conservative behaviour for rows that state no year.
            const year = trustedReleaseYear(item);
            const [primary] = buildDashboardTmdbAttempts(item);
            // The resolved media type REPLACES the routing one rather
            // than joining it: a Stalker embedded-VOD series routes as
            // 'movie' on positive series evidence, and keeping that key
            // would make the watched show exclude an unrelated film of
            // the same name. Rows the builder cannot classify at all keep
            // their routing type, which is then the only thing known.
            const type = primary
                ? primary.mediaType === 'tv'
                    ? 'series'
                    : 'movie'
                : item.type;

            addTitle(type, item.title, year);
            if (primary) {
                addTitle(type, primary.title, year);
                addTitle(type, primary.originalTitle, year);
            }
        };

        this.data.globalRecentItems().forEach(add);
        this.data.globalFavoriteItems().forEach(add);
        return { exact, baseYears };
    }

    private async attachMatches(
        candidates: readonly RecommendationCandidate[]
    ): Promise<LoadedRecommendations> {
        if (candidates.length === 0) {
            return EMPTY_LOAD;
        }
        // Both aliases go into the ONE batched `matchTitles` call; the index
        // lookup prefers the localized form. Built with a loop rather than
        // flatMap — the web app compiles this lib against `lib: es2018`,
        // which predates Array.prototype.flatMap.
        const queryTitles: string[] = [];
        for (const candidate of candidates) {
            queryTitles.push(candidate.title);
            if (candidate.originalTitle) {
                queryTitles.push(candidate.originalTitle);
            }
        }
        const matches = await this.matchCache.read(
            () => [this.catalogKey(), this.parentalLock.version(), queryTitles],
            () =>
                this.titleMatch.matchTitles(queryTitles, {
                    includeStalker: true,
                })
        );
        return { candidates, matches };
    }
}
