import type {
    SportsBroadcastState,
    SportsFollows,
    SportsGuideChannelOption,
    SportsGuideEvidence,
    SportsGuideMatch,
    SportsGuideShow,
    SportsGuideShowing,
} from '@iptvnator/shared/interfaces';

/** Where a match sits on the clock, by the shows on the user's channels. */
export type SportsTiming = 'now' | 'later' | 'past' | 'none';

export interface SportsFilters {
    sport: string;
    query: string;
    /** Keep only matches whose current or next showing is live. */
    liveOnly: boolean;
    /** A league key from the team dictionary; empty means every league. */
    league?: string;
    /** Keep only followed teams and leagues and pinned matches. */
    mineOnly?: boolean;
}

export type { SportsFollows };

export const NO_SPORTS_FOLLOWS: SportsFollows = {
    teams: [],
    leagues: [],
    pins: [],
};

/** A section of the list: the viewer's own matches, then by the clock. */
export type SportsSectionKind = 'mine' | SportsTiming;

export interface SportsMatchRow {
    match: SportsGuideMatch;
    timing: SportsTiming;
    /** The show that is on now on an exact channel, with that channel. */
    playable: SportsPlayable | null;
    /** The showing the row speaks about: on now, else next, else last. */
    focus: SportsGuideShowing;
    /** Where to watch the focus showing: own channels, else guide channels. */
    channels: string[];
    /** Start of the focus showing: a replay tonight sorts by tonight. */
    startMs: number;
    /** A followed team or league plays, or the match is pinned. */
    mine: boolean;
}

export interface SportsPlayable {
    show: SportsGuideShow;
    option: SportsGuideChannelOption;
}

export interface SportsSection {
    timing: SportsSectionKind;
    rows: SportsMatchRow[];
}

/**
 * A 24-hour clock in every language, like the rest of the guide. `h23`
 * rather than `hour12: false`, which prints midnight as 24:00 in some
 * engines.
 */
export const SPORTS_CLOCK = {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
} as Intl.DateTimeFormatOptions;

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

/** The guide is sure of a `live` or a `replay`; the rest is a judgement. */
export function isSureState(state: SportsBroadcastState): boolean {
    return state === 'live' || state === 'replay';
}

/** A label and its explanation as one line; a label may end in `?`. */
export function sportsSentence(label: string, reason: string): string {
    if (!reason) return label;
    return /[.!?？。]$/u.test(label)
        ? `${label} ${reason}`
        : `${label}. ${reason}`;
}

/** `live`, `replay` or `unknown`: the word a row shows for a state. */
export function sportsStateWord(
    state: SportsBroadcastState
): 'live' | 'replay' | 'unknown' {
    return isLiveState(state)
        ? 'live'
        : state === 'unknown'
          ? 'unknown'
          : 'replay';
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

/** Own channel names of a showing; the guide's names when it has none. */
export function sportsChannels(
    showing: SportsGuideShowing,
    playlistId: string
): string[] {
    const own = ([] as string[]).concat(
        ...showing.shows.map((show) =>
            optionsFor(show, playlistId)
                .filter(isExactOption)
                .map((option) => option.name)
        )
    );
    const names = own.length ? own : showing.shows.map((show) => show.channel);
    return [...new Set(names.filter(Boolean))];
}

/**
 * A pin survives a guide refresh: the two sides and the day, not the
 * match id, which changes with every listing that joins or leaves.
 */
export function sportsPinKey(match: SportsGuideMatch): string {
    if (!match.sides?.length) return match.id;
    const sides = match.sides.map((side) => side.key).sort();
    const day = new Date(match.startMs).toISOString().slice(0, 10);
    return `${sides.join('/')}@${day}`;
}

/** A followed team or league plays, or the match itself is pinned. */
export function isSportsMine(
    match: SportsGuideMatch,
    follows: SportsFollows
): boolean {
    return (
        follows.pins.includes(sportsPinKey(match)) ||
        (!!match.league && follows.leagues.includes(match.league.key)) ||
        (match.sides ?? []).some((side) => follows.teams.includes(side.key))
    );
}

/** `list` with `key` added, or removed when it is already there. */
export function toggleSportsKey(
    list: readonly string[],
    key: string
): string[] {
    return list.includes(key)
        ? list.filter((item) => item !== key)
        : [...list, key];
}

/**
 * Everything but the sport and the league: their menus count what the rest
 * leaves.
 */
export function filterSportsMatches(
    matches: readonly SportsGuideMatch[],
    filters: Omit<SportsFilters, 'sport' | 'league'>,
    playlistId = '',
    nowMs = 0,
    follows: SportsFollows = NO_SPORTS_FOLLOWS
): SportsGuideMatch[] {
    const words = fold(filters.query.trim()).split(/\s+/).filter(Boolean);
    return matches.filter(
        (match) =>
            (!filters.liveOnly ||
                isLiveState(sportsFocus(match, playlistId, nowMs).state)) &&
            (!filters.mineOnly || isSportsMine(match, follows)) &&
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

const SECTION_ORDER: SportsSectionKind[] = [
    'mine',
    'now',
    'later',
    'past',
    'none',
];

/**
 * Matches grouped by clock position, each group in start order. The
 * viewer's own matches that are on or still ahead come first, once.
 */
export function sportsSections(
    matches: readonly SportsGuideMatch[],
    playlistId: string,
    nowMs: number,
    follows: SportsFollows = NO_SPORTS_FOLLOWS
): SportsSection[] {
    const groups = new Map<SportsSectionKind, SportsMatchRow[]>();
    for (const match of matches) {
        const timing = sportsTiming(match, playlistId, nowMs);
        const focus = sportsFocus(match, playlistId, nowMs);
        const mine = isSportsMine(match, follows);
        const ahead =
            timing === 'now' ||
            timing === 'later' ||
            (timing === 'none' && focus.stopMs > nowMs);
        const kind: SportsSectionKind = mine && ahead ? 'mine' : timing;
        const rows = groups.get(kind) ?? [];
        rows.push({
            match,
            timing,
            playable:
                timing === 'now'
                    ? sportsPlayable(match, playlistId, nowMs)
                    : null,
            focus,
            channels: sportsChannels(focus, playlistId),
            startMs:
                focus === match.showings[0] ? match.startMs : focus.startMs,
            mine,
        });
        groups.set(kind, rows);
    }
    return SECTION_ORDER.filter((timing) => groups.has(timing)).map(
        (timing) => ({
            timing,
            rows: (groups.get(timing) ?? []).sort(
                (a, b) => a.startMs - b.startMs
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
