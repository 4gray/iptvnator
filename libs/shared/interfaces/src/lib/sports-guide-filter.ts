import type {
    SportsBroadcastState,
    SportsFollows,
    SportsGuideChannelOption,
    SportsGuideMatch,
    SportsGuideShow,
    SportsGuideShowing,
} from './sports-guide.interface';

/**
 * The Sports screen's filters as pure functions. The screen narrows an
 * answer with them, and the worker runs the same ones before it cuts a busy
 * day to `SPORTS_GUIDE_MAX_MATCHES`, so both always agree on what a filter
 * keeps.
 */

/** The filters that do not depend on the sport and league menus. */
export interface SportsMatchFilters {
    query: string;
    /** Keep only matches whose current or next showing is live. */
    liveOnly: boolean;
    /** Keep only followed teams and leagues and pinned matches. */
    mineOnly?: boolean;
}

const NO_FOLLOWS: SportsFollows = { teams: [], leagues: [], pins: [] };

/** An exact binding makes a show watchable; a name match is only a hint. */
export function isExactSportsOption(option: SportsGuideChannelOption): boolean {
    return option.via === 'id' || option.via === 'manual';
}

export function sportsOptionsFor(
    show: SportsGuideShow,
    playlistId: string
): SportsGuideChannelOption[] {
    return show.options.filter(
        (option) => !playlistId || option.playlistId === playlistId
    );
}

export function isLiveSportsState(state: SportsBroadcastState): boolean {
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
    const exact = (show: SportsGuideShow) =>
        sportsOptionsFor(show, playlistId).some(isExactSportsOption);
    const own = match.showings.filter((showing) => showing.shows.some(exact));
    const pool = own.length ? own : match.showings;
    const shows = (showing: SportsGuideShowing) =>
        own.length ? showing.shows.filter(exact) : showing.shows;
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
 * `offsetMs` moves a start in the provider's clock to the displayed one, so
 * the worker names the same day as the screen.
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

const fold = (text: string) => text.toLowerCase().replace(/ё/g, 'е');

function matchesQuery(match: SportsGuideMatch, words: string[]): boolean {
    if (!words.length) return true;
    const shows = ([] as SportsGuideShow[]).concat(
        ...match.showings.map((showing) => showing.shows)
    );
    const text = fold(
        [
            match.title,
            match.league?.name ?? '',
            ...(match.variants ?? []),
            ...shows.map((show) =>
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

/**
 * Everything but the sport and the league: their menus count what the rest
 * leaves.
 */
export function filterSportsMatches(
    matches: readonly SportsGuideMatch[],
    filters: SportsMatchFilters,
    playlistId = '',
    nowMs = 0,
    follows: SportsFollows = NO_FOLLOWS,
    offsetMs = 0
): SportsGuideMatch[] {
    const words = fold(filters.query.trim()).split(/\s+/).filter(Boolean);
    return matches.filter(
        (match) =>
            (!filters.liveOnly ||
                isLiveSportsState(
                    sportsFocus(match, playlistId, nowMs).state
                )) &&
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
