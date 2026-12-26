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
    /** `PORTALS.GENRES` keys of the title, e.g. `DRAMA`. */
    readonly genres: readonly string[];
}

/** TMDB genre ids (movie and TV) → the app's `PORTALS.GENRES` keys. */
const GENRE_KEYS: Readonly<Record<number, readonly string[]>> = {
    28: ['ACTION'],
    12: ['ADVENTURE'],
    16: ['ANIMATION'],
    35: ['COMEDY'],
    80: ['CRIME'],
    99: ['DOCUMENTARY'],
    18: ['DRAMA'],
    10751: ['FAMILY'],
    14: ['FANTASY'],
    36: ['HISTORY'],
    27: ['HORROR'],
    10402: ['MUSIC'],
    9648: ['MYSTERY'],
    10749: ['ROMANCE'],
    878: ['SCIENCE_FICTION'],
    53: ['THRILLER'],
    10752: ['WAR'],
    37: ['WESTERN'],
    10759: ['ACTION', 'ADVENTURE'],
    10765: ['SCIENCE_FICTION', 'FANTASY'],
    10768: ['WAR'],
};

export function forYouGenreKeys(ids: readonly number[] | undefined): string[] {
    const keys = new Set<string>();
    for (const id of ids ?? []) {
        for (const key of GENRE_KEYS[id] ?? []) {
            keys.add(key);
        }
    }
    return [...keys];
}

/** How a card stands in the list of one seed that recommends it. */
const RANK_DEPTH = 20;

/**
 * The weight of a card in the mix: every seed that recommends it counts
 * once, a little more the higher the card stands in that seed's list, and
 * the TMDB rating breaks ties. A title three seeds agree on therefore
 * always leads one that a single seed puts first.
 */
function mixScore(ranks: readonly number[], rating: string | null): number {
    let score = rating ? Number(rating) / 40 : 0;
    for (const rank of ranks) {
        score += 1 + 0.5 * (1 - Math.min(rank, RANK_DEPTH) / RANK_DEPTH);
    }
    return score;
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
    /** Every card as one list, the strongest suggestion first. */
    readonly mix: readonly ForYouCard[];
    /** Genres of the cards before the genre filter, most frequent first. */
    readonly genres: readonly string[];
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
    /** `forYouCardKey` → place in each recommending seed's list, same order. */
    readonly ranksByCard?: ReadonlyMap<string, readonly number[]>;
    readonly genresByCard?: ReadonlyMap<string, readonly string[]>;
    /** Only cards of this genre; `null` or absent: all. */
    readonly genre?: string | null;
    /** Which copy of a title to open, as on the dashboard rails. */
    readonly rankOf?: Parameters<typeof buildRecommendationItems>[3];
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
    let cards: (ForYouCard & { seedKeys: string[]; score: number })[] = [];
    const items = buildRecommendationItems(
        input.candidates.filter(
            (candidate) => !input.dismissed.has(forYouCardKey(candidate))
        ),
        input.matches,
        Number.MAX_SAFE_INTEGER,
        input.rankOf
    );
    for (const item of items) {
        const key = forYouCardKey(item);
        const allSeedKeys = input.seedKeysByCard.get(key) ?? [];
        const allRanks = input.ranksByCard?.get(key) ?? [];
        const seedKeys: string[] = [];
        const ranks: number[] = [];
        for (const [index, seedKey] of allSeedKeys.entries()) {
            if (seedsByKey.has(seedKey)) {
                seedKeys.push(seedKey);
                ranks.push(allRanks[index] ?? RANK_DEPTH);
            }
        }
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
            genres: input.genresByCard?.get(key) ?? [],
            score: mixScore(ranks, item.rating),
        });
    }

    const genreCounts = new Map<string, number>();
    for (const card of cards) {
        for (const genre of card.genres) {
            genreCounts.set(genre, (genreCounts.get(genre) ?? 0) + 1);
        }
    }
    const genres = [...genreCounts]
        .sort((a, b) => b[1] - a[1])
        .map(([genre]) => genre);
    const { genre } = input;
    if (genre) {
        cards = cards.filter((card) => card.genres.includes(genre));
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

    const mix = [...cards].sort((a, b) => b.score - a.score);
    return { top, groups, mix, genres, total: cards.length };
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
    const distinct = (seeds: readonly ForYouSeed[]) => {
        const seen = new Set<string>();
        return seeds.filter((seed) => {
            const fresh = !seen.has(seed.key) && !muted.has(seed.key);
            seen.add(seed.key);
            return fresh;
        });
    };
    const fromWatched = distinct(watched);
    const without = (seeds: readonly ForYouSeed[], head: ForYouSeed[]) => {
        const keys = new Set(head.map((seed) => seed.key));
        return seeds.filter((seed) => !keys.has(seed.key));
    };
    // A favorite counts as covered only when its watch is recent enough to
    // be picked anyway, not when it sits anywhere in the history.
    const outside = without(
        distinct(favorites),
        fromWatched.slice(0, Math.max(0, limit - favoriteSlots))
    );
    const reserved = Math.min(favoriteSlots, outside.length);
    const head = fromWatched.slice(0, limit - reserved);
    const picked = [...head, ...without(outside, head)].slice(0, limit);
    // Places no favorite needed go back to the watch history.
    return [...picked, ...without(fromWatched, picked)].slice(0, limit);
}
