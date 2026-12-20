import type {
    SportsBroadcastState,
    SportsGuideChannelOption,
    SportsGuideEvidence,
    SportsGuideMatch,
    SportsGuideShow,
    SportsWatchCategory,
} from '@iptvnator/shared/interfaces';

/** Where a match sits on the clock, by the shows on the user's channels. */
export type SportsTiming = 'now' | 'later' | 'past' | 'none';

export type SportsCategoryFilter = 'all' | 'live' | 'replay' | 'unknown';

export interface SportsFilters {
    sport: string;
    query: string;
    category: SportsCategoryFilter;
    /** Hide matches without an exact channel in the chosen playlists. */
    mineOnly: boolean;
}

export interface SportsMatchRow {
    match: SportsGuideMatch;
    timing: SportsTiming;
    /** The show that is on now on an exact channel, with that channel. */
    playable: SportsPlayable | null;
}

export interface SportsPlayable {
    show: SportsGuideShow;
    option: SportsGuideChannelOption;
}

export interface SportsSection {
    timing: SportsTiming;
    rows: SportsMatchRow[];
}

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

function exactShows(match: SportsGuideMatch, playlistId: string) {
    return sportsShows(match).filter((show) =>
        optionsFor(show, playlistId).some(isExactOption)
    );
}

/**
 * One vote per match: on now beats later beats past. A past show on an
 * exact channel never makes a later, unbound show look available.
 */
export function sportsTiming(
    match: SportsGuideMatch,
    playlistId: string,
    nowMs: number
): SportsTiming {
    let timing: SportsTiming = 'none';
    for (const show of exactShows(match, playlistId)) {
        if (show.startMs <= nowMs && nowMs < show.stopMs) return 'now';
        if (show.startMs > nowMs) timing = 'later';
        else if (timing === 'none') timing = 'past';
    }
    return timing;
}

const STATE_RANK: Record<SportsBroadcastState, number> = {
    live: 0,
    likelyLive: 1,
    unknown: 2,
    likelyReplay: 3,
    replay: 4,
};

/**
 * The show to start: on now, bound exactly, with a channel id to open.
 * A live show wins over a replay that happens to be on at the same time.
 */
export function sportsPlayable(
    match: SportsGuideMatch,
    playlistId: string,
    nowMs: number
): SportsPlayable | null {
    const candidates = exactShows(match, playlistId)
        .filter((show) => show.startMs <= nowMs && nowMs < show.stopMs)
        .sort(
            (a, b) =>
                STATE_RANK[a.evidence?.state ?? 'unknown'] -
                STATE_RANK[b.evidence?.state ?? 'unknown']
        );
    for (const show of candidates) {
        const option = optionsFor(show, playlistId).find(
            (item) => isExactOption(item) && !!item.itemId
        );
        if (option) return { show, option };
    }
    return null;
}

const fold = (text: string) => text.toLowerCase().replace(/ё/g, 'е');

function matchesQuery(match: SportsGuideMatch, words: string[]): boolean {
    if (!words.length) return true;
    const text = fold(
        [
            match.title,
            ...(match.variants ?? []),
            ...sportsShows(match).map(
                (show) => show.channel + ' ' + show.title
            ),
        ].join(' ')
    );
    return words.every((word) => text.includes(word));
}

const CATEGORY: Record<SportsCategoryFilter, SportsWatchCategory | null> = {
    all: null,
    live: 'live',
    replay: 'replay',
    unknown: 'unknown',
};

/** Everything but the sport: the sport chips count what the rest leaves. */
export function filterSportsMatches(
    matches: readonly SportsGuideMatch[],
    filters: Omit<SportsFilters, 'sport'>
): SportsGuideMatch[] {
    const words = fold(filters.query.trim()).split(/\s+/).filter(Boolean);
    const category = CATEGORY[filters.category];
    return matches.filter(
        (match) =>
            (!filters.mineOnly || match.watch !== 'unmatched') &&
            (!category || match.watch === category) &&
            matchesQuery(match, words)
    );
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

const SECTION_ORDER: SportsTiming[] = ['now', 'later', 'past', 'none'];

/** Matches grouped by clock position, each group in start order. */
export function sportsSections(
    matches: readonly SportsGuideMatch[],
    playlistId: string,
    nowMs: number
): SportsSection[] {
    const groups = new Map<SportsTiming, SportsMatchRow[]>();
    for (const match of matches) {
        const timing = sportsTiming(match, playlistId, nowMs);
        const rows = groups.get(timing) ?? [];
        rows.push({
            match,
            timing,
            playable:
                timing === 'now'
                    ? sportsPlayable(match, playlistId, nowMs)
                    : null,
        });
        groups.set(timing, rows);
    }
    return SECTION_ORDER.filter((timing) => groups.has(timing)).map(
        (timing) => ({
            timing,
            rows: (groups.get(timing) ?? []).sort(
                (a, b) => a.match.startMs - b.match.startMs
            ),
        })
    );
}

/**
 * The viewer-facing explanation of a verdict. The engine has one reason per
 * heuristic; the screen groups them by what the viewer can check.
 */
const REASON_KEYS: Record<string, string> = {
    date: 'OLDER_DATE',
    parallel: 'PARALLEL_LIVE',
    parallelThenRepeat: 'SAME_TIME',
    threeGrids: 'SAME_TIME',
    staggered: 'SAME_TIME',
    twoThenRepeat: 'SAME_TIME',
    symbolLive: 'SAME_TIME',
    earlierLive: 'EARLIER_LIVE',
    historyLive: 'EARLIER_LIVE',
    historyRun: 'EARLIER_LIVE',
    historySeries: 'EARLIER_LIVE',
    compactLive: 'EARLIER_LIVE',
    sameListing: 'SHOWN_BEFORE',
    sameEpisode: 'SHOWN_BEFORE',
    repeatRun: 'SHOWN_BEFORE',
    historyReturn: 'SHOWN_BEFORE',
    historyEpisode: 'SHOWN_BEFORE',
    frequentRepeat: 'SHOWN_BEFORE',
    shorterEdition: 'SHOWN_BEFORE',
    datedEdition: 'SHOWN_BEFORE',
    dailyRounds: 'SHOWN_BEFORE',
    symbolReturn: 'SHOWN_BEFORE',
    channelLive: 'CHANNEL_HABIT',
    channelLong: 'CHANNEL_HABIT',
    channelWeekly: 'CHANNEL_HABIT',
    channelWeeklyParallel: 'CHANNEL_HABIT',
    laterKickoff: 'TIME_DISPUTE',
    longerSlot: 'OTHER_GAME',
    otherGame: 'OTHER_GAME',
    conflict: 'CONFLICT',
    insufficient: 'INSUFFICIENT',
};

const MARKED = new Set(['title', 'category', 'description']);

/** Translation key under `SPORTS.REASON`. Unknown reasons read as undecided. */
export function sportsReasonKey(evidence: SportsGuideEvidence): string {
    if (MARKED.has(evidence.reason)) {
        return evidence.state === 'live' ? 'MARKED_LIVE' : 'MARKED_REPLAY';
    }
    return REASON_KEYS[evidence.reason] ?? 'INSUFFICIENT';
}

const KNOWN_SPORTS = new Set([
    'soccer',
    'basketball',
    'hockey',
    'tennis',
    'americanFootball',
    'futsal',
    'tableTennis',
    'baseball',
    'handball',
    'rugby',
    'waterPolo',
    'volleyball',
]);

/** `likelyLive` → `LIKELY_LIVE`: engine ids as translation key segments. */
export function sportsKey(value: string): string {
    return value.replace(/[A-Z]/g, (letter) => '_' + letter).toUpperCase();
}

/** Translation key under `SPORTS.SPORT`. */
export function sportsSportKey(sport: string): string {
    return KNOWN_SPORTS.has(sport) ? sportsKey(sport) : 'OTHER';
}

/** Translation key under `SPORTS.DAY` for a day offset from today. */
export function sportsDayKey(offset: number): string {
    return offset < 0 ? 'YESTERDAY' : offset > 0 ? 'TOMORROW' : 'TODAY';
}
