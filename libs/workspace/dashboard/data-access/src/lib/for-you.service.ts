import { computed, Injectable, inject, signal } from '@angular/core';
import { SourceChoiceService } from '@iptvnator/portal/shared/data-access';
import { CatalogTitleMatchService } from '@iptvnator/services/catalog-title-match';
import {
    CatalogTitleMatch,
    PortalActivityItem,
} from '@iptvnator/shared/interfaces';
import { createLogger } from '@iptvnator/shared/logging';
import {
    TmdbEnrichmentService,
    type TmdbMatchService,
} from '@iptvnator/shared/tmdb-runtime';
import { DashboardDataService } from './dashboard-data.service';
import { buildExclusionIndex } from './dashboard-recommendations-exclusion';
import {
    ExclusionIndex,
    RecommendationCandidate,
    buildLoadKey,
    isExcludedCandidate,
    toCandidates,
} from './dashboard-recommendations.util';
import { buildDashboardTmdbAttempts } from './dashboard-tmdb-lookup.util';
import {
    DashboardTmdbMatchItem,
    dashboardTmdbChoiceToken,
    dashboardTmdbMatchIdentity,
    resolveDashboardTmdbDetails,
} from './dashboard-tmdb-match.util';
import {
    ForYouPreferencesService,
    forYouCardKey,
    forYouSeedKey,
} from './for-you-preferences.service';
import {
    ForYouList,
    ForYouListsService,
    forYouPickKey,
} from './for-you-lists.service';
import { SeedAnswer, listSeeds, toAnswer } from './for-you-seeds';
import { ForYouSeed, buildForYouView, pickForYouSeeds } from './for-you.util';

const logger = createLogger('ForYou');

/** Watched and favorited titles the page starts from. */
const MAX_SEEDS = 8;
/** Places among them kept for favorites that were not watched recently. */
const FAVORITE_SLOTS = 2;

interface ForYouLoaded {
    readonly seeds: readonly ForYouSeed[];
    readonly candidates: readonly RecommendationCandidate[];
    readonly matches: readonly CatalogTitleMatch[];
    readonly seedKeysByCard: ReadonlyMap<string, readonly string[]>;
    readonly ranksByCard: ReadonlyMap<string, readonly number[]>;
    readonly genresByCard: ReadonlyMap<string, readonly string[]>;
}

const EMPTY: ForYouLoaded = {
    seeds: [],
    candidates: [],
    matches: [],
    seedKeysByCard: new Map(),
    ranksByCard: new Map(),
    genresByCard: new Map(),
};

type SeedSource = DashboardTmdbMatchItem &
    Pick<PortalActivityItem, 'title' | 'type'> & { poster_url?: string | null };

/**
 * Data of the For you page (Settings → Labs → For you): the dashboard's
 * "Because you watched" idea with more seeds, favorites counted, and every
 * card keeping the list of watched titles that recommend it.
 *
 * Seeds are answered one after another: TMDB is asked for all of them at
 * once, but the catalog match (`DB_MATCH_TITLES`, seconds on a large
 * catalog) runs per seed, and the page shows each seed's cards as soon as
 * its match lands. Muting a seed or dismissing a card applies on read, so
 * the page answers at once; a mute also changes the seed set, which the
 * next `load()` picks up.
 *
 * With one of the viewer's own lists active (`ForYouListsService`) the
 * seeds are that list's TMDB titles instead, asked for by id.
 *
 * Needs the TMDB opt-in and the Electron DB worker, as the rail does.
 */
@Injectable({ providedIn: 'root' })
export class ForYouService {
    private readonly enrichment = inject(TmdbEnrichmentService);
    private readonly titleMatch = inject(CatalogTitleMatchService);
    private readonly data = inject(DashboardDataService);
    private readonly preferences = inject(ForYouPreferencesService);
    private readonly lists = inject(ForYouListsService);
    /** A title that only a source that does not answer holds is left out. */
    private readonly rankOf = inject(SourceChoiceService).rankOf();

    private readonly loaded = signal<ForYouLoaded>(EMPTY);
    readonly loading = signal(false);
    /** The genre the page is narrowed to; `null`: every genre. */
    readonly genre = signal<string | null>(null);

    /**
     * Seeds that count now: the loaded ones the viewer has not muted since,
     * or, in a list, the ones still in it and switched on.
     */
    readonly seeds = computed(() => {
        const list = this.lists.activeList();
        const { seeds } = this.loaded();
        if (list) {
            const counted = new Set(listSeeds(list).map((seed) => seed.key));
            return seeds.filter((seed) => counted.has(seed.key));
        }
        const muted = this.preferences.mutedKeys();
        return seeds.filter(
            (seed) => seed.origin !== 'picked' && !muted.has(seed.key)
        );
    });

    /** Every catalog copy the cards could open, for the source checks. */
    readonly candidateMatches = computed(() =>
        this.titleMatch.visibleMatches(this.loaded().matches)
    );

    readonly view = computed(() => {
        const { matches, ...loaded } = this.loaded();
        return buildForYouView({
            ...loaded,
            seeds: this.seeds(),
            matches: this.titleMatch.visibleMatches(matches),
            dismissed: this.preferences.dismissedKeys(),
            genre: this.genre(),
            rankOf: this.rankOf,
        });
    });

    private loadedKey: string | null = null;
    private shownListId: string | null = null;
    private rerunQueued = false;
    /** Raised when what is on screen no longer belongs to a running load. */
    private generation = 0;

    constructor() {
        if (typeof window !== 'undefined') {
            // Another viewer must not see this one's titles, not even
            // until their own load answers.
            window.addEventListener('iptvnator-profile-switched', () =>
                this.clear()
            );
        }
    }

    private clear(): void {
        this.generation++;
        this.loadedKey = null;
        this.loaded.set(EMPTY);
    }
    private matches: TmdbMatchService | null = null;

    get isAvailable(): boolean {
        return this.enrichment.isEnabled() && this.titleMatch.isAvailable;
    }

    async load(): Promise<void> {
        if (!this.isAvailable) {
            return;
        }
        this.matches ??= (await this.enrichment.getMatches?.()) ?? null;
        const list = this.lists.activeList();
        if ((list?.id ?? null) !== this.shownListId) {
            // Another list: its cards must not sit under the old titles,
            // and a load still running for them must not bring them back.
            this.shownListId = list?.id ?? null;
            this.clear();
        }
        if (this.loading()) {
            this.rerunQueued = true;
            return;
        }
        const seeds = list ? listSeeds(list) : this.selectSeeds();
        const excluded = buildExclusionIndex([
            ...this.data.globalRecentItems(),
            ...this.data.globalFavoriteItems(),
        ]);
        const loadKey = this.loadKeyOf(list, seeds, excluded);
        if (loadKey === this.loadedKey) {
            return;
        }

        this.loading.set(true);
        try {
            const generation = this.generation;
            const complete = await this.loadSeeds(seeds, excluded, generation);
            // A seed TMDB did not answer for may answer next time.
            if (generation === this.generation) {
                this.loadedKey = complete ? loadKey : null;
            }
        } catch (error) {
            logger.warn('For you load failed:', error);
            this.loadedKey = null;
        } finally {
            this.loading.set(false);
        }

        if (this.rerunQueued) {
            this.rerunQueued = false;
            await this.load();
        }
    }

    /** Everything a load depends on: equal keys mean an equal answer. */
    private loadKeyOf(
        list: ForYouList | null,
        seeds: readonly ForYouSeed[],
        excluded: ExclusionIndex
    ): string {
        return [
            this.enrichment.language(),
            list?.id ?? '',
            // A switched-off title is kept out of the suggestions as well.
            (list?.titles ?? []).map(forYouPickKey).join(','),
            // A title matched again in its detail view recommends others.
            seeds
                .map((seed) => `${seed.key}=${this.matchToken(seed)}`)
                .join('||'),
            buildLoadKey(
                seeds
                    .map((seed) => seed.item)
                    .filter((item) => item !== undefined),
                excluded,
                this.catalogKey()
            ),
        ].join('//');
    }

    /** Asks again even when nothing the page reads has changed. */
    async refresh(): Promise<void> {
        this.loadedKey = null;
        await this.load();
    }

    /** Returns whether every seed was answered. */
    private async loadSeeds(
        seeds: readonly ForYouSeed[],
        excluded: ExclusionIndex,
        generation: number
    ): Promise<boolean> {
        if (seeds.length === 0) {
            this.loaded.set(EMPTY);
            return true;
        }
        const pending = seeds.map((seed) => this.recommendationsFor(seed));
        // Every title of the active list, the switched-off ones too.
        const seedKeys = new Set([
            ...seeds.map((seed) => seed.key),
            ...(this.lists.activeList()?.titles ?? []).map(forYouPickKey),
        ]);
        const candidates: RecommendationCandidate[] = [];
        const matches: CatalogTitleMatch[] = [];
        const seedKeysByCard = new Map<string, string[]>();
        const ranksByCard = new Map<string, number[]>();
        const genresByCard = new Map<string, readonly string[]>();
        let complete = true;

        for (const [index, seed] of seeds.entries()) {
            const answer = await pending[index];
            if (generation !== this.generation) {
                return false;
            }
            if (!answer) {
                complete = false;
                continue;
            }
            const fresh: RecommendationCandidate[] = [];
            for (const [rank, entry] of answer.candidates.entries()) {
                // A picked title is no suggestion for its own list.
                if (
                    isExcludedCandidate(entry, excluded) ||
                    seedKeys.has(forYouPickKey(entry))
                ) {
                    continue;
                }
                const key = forYouCardKey(entry);
                const known = seedKeysByCard.get(key);
                if (known) {
                    known.push(seed.key);
                    ranksByCard.get(key)?.push(rank);
                } else {
                    seedKeysByCard.set(key, [seed.key]);
                    ranksByCard.set(key, [rank]);
                    genresByCard.set(
                        key,
                        answer.genres.get(entry.tmdbId) ?? []
                    );
                    fresh.push(entry);
                }
            }
            candidates.push(...fresh);
            const found = await this.matchCandidates(fresh);
            // `matchTitles` answers a failed lookup with nothing as well,
            // so an empty answer is asked for again on the next visit.
            if (fresh.length > 0 && found.length === 0) {
                complete = false;
            }
            if (generation !== this.generation) {
                return false;
            }
            matches.push(...found);
            this.loaded.set({
                seeds,
                candidates: [...candidates],
                matches: [...matches],
                seedKeysByCard: new Map(seedKeysByCard),
                ranksByCard: new Map(ranksByCard),
                genresByCard: new Map(genresByCard),
            });
        }
        if (candidates.length === 0) {
            this.loaded.set({ ...EMPTY, seeds });
        }
        return complete;
    }

    /** `null`: TMDB did not answer for this seed. */
    private async recommendationsFor(
        seed: ForYouSeed
    ): Promise<SeedAnswer | null> {
        if (!seed.item) {
            return this.recommendationsForPick(seed);
        }
        const identity = this.identityOf(seed.item);
        const choice = identity && this.matches?.read(identity);
        try {
            const resolved = await resolveDashboardTmdbDetails(
                this.enrichment,
                seed.item,
                this.matches,
                identity,
                choice
            );
            if (!resolved) {
                return null;
            }
            const { attempt, details } = resolved;
            const results = details?.recommendations?.results ?? [];
            return toAnswer(
                results,
                toCandidates(
                    results,
                    attempt.mediaType,
                    seed.title,
                    [identity],
                    identity
                        ? dashboardTmdbChoiceToken(choice, identity.mediaType)
                        : ''
                )
            );
        } catch (error) {
            logger.warn('For you seed lookup failed:', error);
            return null;
        }
    }

    private async recommendationsForPick(
        seed: ForYouSeed
    ): Promise<SeedAnswer | null> {
        const mediaType = seed.type === 'series' ? 'tv' : 'movie';
        const details = await this.enrichment.getDetailsForMatch(
            mediaType,
            seed.tmdbId ?? 0
        );
        if (!details) {
            return null;
        }
        const results = details.recommendations?.results ?? [];
        return toAnswer(
            results,
            toCandidates(results, mediaType, seed.title, [null], '')
        );
    }

    private async matchCandidates(
        candidates: readonly RecommendationCandidate[]
    ): Promise<CatalogTitleMatch[]> {
        const titles: string[] = [];
        for (const candidate of candidates) {
            titles.push(candidate.title);
            if (candidate.originalTitle) {
                titles.push(candidate.originalTitle);
            }
        }
        return titles.length === 0
            ? []
            : this.titleMatch.matchTitles(titles, { includeStalker: true });
    }

    /** The viewer's TMDB match choice for a seed's row, for the load key. */
    private matchToken(seed: ForYouSeed): string {
        const identity = seed.item ? this.identityOf(seed.item) : null;
        return identity
            ? dashboardTmdbChoiceToken(
                  this.matches?.read(identity),
                  identity.mediaType
              )
            : '';
    }

    private identityOf(item: DashboardTmdbMatchItem) {
        const position =
            item.source === 'xtream' && item.type === 'series'
                ? this.data.getPlaybackPositionForItem(
                      item as Parameters<
                          DashboardDataService['getPlaybackPositionForItem']
                      >[0]
                  )
                : null;
        return dashboardTmdbMatchIdentity(item, position);
    }

    private selectSeeds(): ForYouSeed[] {
        const toSeeds = (
            items: readonly SeedSource[],
            origin: ForYouSeed['origin']
        ): ForYouSeed[] =>
            items
                .filter(
                    (item) =>
                        (item.type === 'movie' || item.type === 'series') &&
                        this.canSeed(item)
                )
                .map((item) => ({
                    key: forYouSeedKey(item),
                    title: item.title,
                    origin,
                    type: item.type as ForYouSeed['type'],
                    posterUrl: item.poster_url || null,
                    item,
                }));
        return pickForYouSeeds(
            toSeeds(this.data.globalRecentVodItems(), 'watched'),
            toSeeds(this.data.globalFavoriteItems(), 'favorite'),
            this.preferences.mutedKeys(),
            MAX_SEEDS,
            FAVORITE_SLOTS
        );
    }

    /** A row the viewer took off TMDB, or one TMDB cannot be asked about. */
    private canSeed(item: SeedSource): boolean {
        const identity = this.identityOf(item);
        const token = identity
            ? dashboardTmdbChoiceToken(
                  this.matches?.read(identity),
                  identity.mediaType
              )
            : '';
        return (
            token !== 'provider' &&
            (token !== '' || buildDashboardTmdbAttempts(item).length > 0)
        );
    }

    private catalogKey(): string {
        return this.data
            .playlists()
            .map((playlist) => playlist._id)
            .sort()
            .join(',');
    }
}
