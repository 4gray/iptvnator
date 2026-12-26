import type {
    SportsBroadcastState,
    SportsFollows,
    SportsGuideChannelOption,
    SportsGuideMatch,
    SportsGuideShow,
    SportsGuideShowing,
} from './sports-guide.interface';

/**
 * The Sports guide's filters, shared by the screen and the DB worker so both
 * narrow a day the same way.
 */

export const NO_SPORTS_FOLLOWS: SportsFollows = {
    teams: [],
    leagues: [],
    pins: [],
};

/** An exact binding makes a show watchable; a name match is only a hint. */
export function isExactOption(option: SportsGuideChannelOption): boolean {
    return option.via === 'id' || option.via === 'manual';
}

export function optionsFor(
    show: SportsGuideShow,
    playlistId: string
): SportsGuideChannelOption[] {
    return show.options.filter(
        (option) => !playlistId || option.playlistId === playlistId
    );
}

/** Every programme row of a match, across its showings. */
export function sportsShows(match: SportsGuideMatch): SportsGuideShow[] {
    return ([] as SportsGuideShow[]).concat(
        ...match.showings.map((showing) => showing.shows)
    );
}

const fold = (text: string) => text.toLowerCase().replace(/ё/g, 'е');

function matchesQuery(match: SportsGuideMatch, words: string[]): boolean {
    if (!words.length) return true;
    const text = fold(
        [
            match.title,
            match.league?.name ?? '',
            ...(match.variants ?? []),
            ...sportsShows(match).map((show) =>
                [
                    show.channel,
                    show.title,
                    ...show.options.map((option) => option.name),
                ].join(' ')
            ),
        ].join(' ')
    );
    return words.every((word) => text.includes(word));
}

export function isLiveState(state: SportsBroadcastState): boolean {
    return state === 'live' || state === 'likelyLive';
}

/**
 * The showing a match is about right now. On the user's channels when the
 * match is on them: the one on air, else the next, else the last. A match
 * on none of them falls back to the guide's own clock.
 */
export function sportsFocus(
    match: SportsGuideMatch,
    playlistId: string,
    nowMs: number
): SportsGuideShowing {
    const mine = (showing: SportsGuideShowing) =>
        showing.shows.some((show) =>
            optionsFor(show, playlistId).some(isExactOption)
        );
    const own = match.showings.filter(mine);
    const pool = own.length ? own : match.showings;
    const shows = (showing: SportsGuideShowing) =>
        own.length
            ? showing.shows.filter((show) =>
                  optionsFor(show, playlistId).some(isExactOption)
              )
            : showing.shows;
    const onNow = pool.find((showing) =>
        shows(showing).some(
            (show) => show.startMs <= nowMs && nowMs < show.stopMs
        )
    );
    if (onNow) return onNow;
    const next = pool
        .filter((showing) =>
            shows(showing).some((show) => show.startMs > nowMs)
        )
        .sort((a, b) => a.startMs - b.startMs)[0];
    return next ?? pool[pool.length - 1] ?? match.showings[0];
}

/**
 * A pin survives a guide refresh: the two sides and the day, not the
 * match id, which changes with every listing that joins or leaves.
 * `offsetMs` turns provider times into the displayed day (the worker's
 * matches are not shifted yet; the screen's are).
 */
export function sportsPinKey(match: SportsGuideMatch, offsetMs = 0): string {
    if (!match.sides?.length) return match.id;
    const sides = match.sides.map((side) => side.key).sort();
    const day = new Date(match.startMs + offsetMs).toISOString().slice(0, 10);
    return `${sides.join('/')}@${day}`;
}

/** A followed team or league plays, or the match itself is pinned. */
export function isSportsMine(
    match: SportsGuideMatch,
    follows: SportsFollows,
    offsetMs = 0
): boolean {
    return (
        follows.pins.includes(sportsPinKey(match, offsetMs)) ||
        (!!match.league && follows.leagues.includes(match.league.key)) ||
        (match.sides ?? []).some((side) => follows.teams.includes(side.key))
    );
}

/** One side of the "All, Live, Replays" switch; no value means all. */
export type SportsAir = 'live' | 'replay';

/** The screen's own filters, as the route hands them to the worker. */
export interface SportsViewFilters {
    sport: string;
    league: string;
    air: SportsAir | '';
    mineOnly: boolean;
}

/**
 * What the Sports view keeps between two visits in one session: the
 * filters, the opened sections, the chosen match and the list position.
 */
export interface SportsViewMemory extends SportsViewFilters {
    opened: readonly string[];
    details: boolean;
    selectedId: string | null;
    scrollTop: number;
}

/** Matches behind each side of the switch; `all` also holds the unclear. */
export interface SportsAirCounts {
    all: number;
    live: number;
    replay: number;
}

/**
 * The side a match is on, by the showing it is about right now. A match the
 * guide cannot tell apart is on neither and shows only under "All".
 */
function sportsAir(
    match: SportsGuideMatch,
    playlistId: string,
    nowMs: number
): SportsAir | null {
    const { state } = sportsFocus(match, playlistId, nowMs);
    if (isLiveState(state)) return 'live';
    return state === 'unknown' ? null : 'replay';
}

export function sportsAirCounts(
    matches: readonly SportsGuideMatch[],
    playlistId = '',
    nowMs = 0
): SportsAirCounts {
    const counts: SportsAirCounts = { all: matches.length, live: 0, replay: 0 };
    for (const match of matches) {
        const air = sportsAir(match, playlistId, nowMs);
        if (air) counts[air]++;
    }
    return counts;
}

/**
 * Everything but the sport and the league: their menus count what the rest
 * leaves.
 */
export function filterSportsMatches(
    matches: readonly SportsGuideMatch[],
    filters: { query: string; air?: SportsAir; mineOnly?: boolean },
    playlistId = '',
    nowMs = 0,
    follows: SportsFollows = NO_SPORTS_FOLLOWS,
    offsetMs = 0
): SportsGuideMatch[] {
    const words = fold(filters.query.trim()).split(/\s+/).filter(Boolean);
    return matches.filter(
        (match) =>
            (!filters.air ||
                sportsAir(match, playlistId, nowMs) === filters.air) &&
            (!filters.mineOnly || isSportsMine(match, follows, offsetMs)) &&
            matchesQuery(match, words)
    );
}

/** Leagues present in the data, most matches first. */
export function sportsLeagues(
    matches: readonly SportsGuideMatch[]
): { key: string; name: string; count: number }[] {
    const leagues = new Map<string, { name: string; count: number }>();
    for (const { league } of matches) {
        if (!league) continue;
        const item = leagues.get(league.key) ?? { name: league.name, count: 0 };
        item.count++;
        leagues.set(league.key, item);
    }
    return [...leagues]
        .map(([key, item]) => ({ key, ...item }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** Sports present in the data, most matches first. */
export function sportsCounts(
    matches: readonly SportsGuideMatch[]
): { sport: string; count: number }[] {
    const counts = new Map<string, number>();
    for (const match of matches)
        counts.set(match.sport, (counts.get(match.sport) ?? 0) + 1);
    return [...counts]
        .map(([sport, count]) => ({ sport, count }))
        .sort((a, b) => b.count - a.count || a.sport.localeCompare(b.sport));
}
