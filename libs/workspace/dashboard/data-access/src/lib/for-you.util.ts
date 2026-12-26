import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import {
    DashboardRecommendationItem,
    RecommendationCandidate,
    buildRecommendationItems,
} from './dashboard-recommendations.util';
import type { DashboardTmdbMatchItem } from './dashboard-tmdb-match.util';
import { forYouCardKey } from './for-you-preferences.service';

/**
 * A title the recommendations start from: a watched or favorited row, or
 * a TMDB title of one of the viewer's own lists ("picked").
 */
export interface ForYouSeed {
    /**
     * `forYouSeedKey` of the row (what a mute is stored under), or
     * `forYouPickKey` of a picked title.
     */
    readonly key: string;
    readonly title: string;
    readonly origin: 'watched' | 'favorite' | 'picked';
    readonly type: 'movie' | 'series';
    readonly posterUrl: string | null;
    /** The activity row; absent on a picked title. */
    readonly item?: DashboardTmdbMatchItem;
    /** The TMDB id of a picked title. */
    readonly tmdbId?: number;
}

/** One recommendation with the watched titles that point at it. */
export interface ForYouCard extends DashboardRecommendationItem {
    readonly key: string;
    /** Titles of the seeds that recommend it, in seed order; never empty. */
    readonly seedTitles: readonly string[];
}

interface ForYouGroup {
    readonly seed: ForYouSeed;
    readonly cards: readonly ForYouCard[];
}

export interface ForYouView {
    /** Recommended by two or more seeds, strongest first. */
    readonly top: readonly ForYouCard[];
    /** The rest, under the first seed that recommends each. */
    readonly groups: readonly ForYouGroup[];
    readonly total: number;
}

export interface ForYouGroupingInput {
    /** Seeds that count, in display order. */
    readonly seeds: readonly ForYouSeed[];
    readonly candidates: readonly RecommendationCandidate[];
    /** Catalog matches the parental lock does not withhold. */
    readonly matches: readonly CatalogTitleMatch[];
    /** `forYouCardKey` → keys of the seeds that recommend the card. */
    readonly seedKeysByCard: ReadonlyMap<string, readonly string[]>;
    readonly dismissed: ReadonlySet<string>;
}

/** Fewer shared recommendations than this stay in their seeds' groups. */
const FOR_YOU_MIN_TOP_CARDS = 3;
const MAX_TOP_CARDS = 18;

/**
 * Lays the matched recommendations out for the For you page. A card that
 * several watched titles point at is the strongest signal there is, so
 * those lead as their own group; every other card sits under the first
 * seed that recommends it. A card whose seeds are all switched off, and a
 * dismissed card, are left out.
 */
export function buildForYouView(input: ForYouGroupingInput): ForYouView {
    const seedsByKey = new Map(input.seeds.map((seed) => [seed.key, seed]));
    const cards: (ForYouCard & { seedKeys: string[] })[] = [];
    const items = buildRecommendationItems(
        input.candidates.filter(
            (candidate) => !input.dismissed.has(forYouCardKey(candidate))
        ),
        input.matches,
        Number.MAX_SAFE_INTEGER
    );
    for (const item of items) {
        const key = forYouCardKey(item);
        const seedKeys = (input.seedKeysByCard.get(key) ?? []).filter(
            (seedKey) => seedsByKey.has(seedKey)
        );
        if (seedKeys.length === 0) {
            continue;
        }
        const seedTitles = seedKeys.map(
            (seedKey) => seedsByKey.get(seedKey)?.title ?? ''
        );
        cards.push({
            ...item,
            key,
            seedKeys,
            seedTitles,
            seedTitle: seedTitles[0],
        });
    }

    const shared = cards.filter((card) => card.seedKeys.length > 1);
    const top =
        shared.length >= FOR_YOU_MIN_TOP_CARDS
            ? [...shared]
                  .sort((a, b) => b.seedKeys.length - a.seedKeys.length)
                  .slice(0, MAX_TOP_CARDS)
            : [];
    const inTop = new Set(top.map((card) => card.key));

    const groups = input.seeds
        .map((seed) => ({
            seed,
            cards: cards.filter(
                (card) => !inTop.has(card.key) && card.seedKeys[0] === seed.key
            ),
        }))
        .filter((group) => group.cards.length > 0);

    return { top, groups, total: cards.length };
}

/**
 * Picks the seeds: the most recent watched titles first, with up to
 * `favoriteSlots` places kept for favorites that are not among them, so a
 * title the viewer starred counts even when it was watched long ago.
 */
export function pickForYouSeeds(
    watched: readonly ForYouSeed[],
    favorites: readonly ForYouSeed[],
    muted: ReadonlySet<string>,
    limit: number,
    favoriteSlots: number
): ForYouSeed[] {
    const distinct = (seeds: readonly ForYouSeed[], taken: Set<string>) => {
        const picked: ForYouSeed[] = [];
        for (const seed of seeds) {
            if (!taken.has(seed.key) && !muted.has(seed.key)) {
                taken.add(seed.key);
                picked.push(seed);
            }
        }
        return picked;
    };
    const taken = new Set<string>();
    const fromWatched = distinct(watched, taken);
    const fromFavorites = distinct(favorites, taken);
    const reserved = Math.min(favoriteSlots, fromFavorites.length);
    const head = fromWatched.slice(0, limit - reserved);
    return [...head, ...fromFavorites.slice(0, limit - head.length)];
}
