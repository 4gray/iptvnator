/**
 * Sports (Settings → Labs → Sports): matches found in the imported XMLTV
 * guide, with every showing and the user's channels that carry it.
 *
 * The scan runs in the read-only EPG worker. These DTOs are all that leaves
 * it: guide text, playlist ids and opaque channel ids. No stream address,
 * source URL or credential is part of a request or a response.
 */

/** What the guide says about one showing, independent of the clock. */
export type SportsBroadcastState =
    'live' | 'likelyLive' | 'replay' | 'likelyReplay' | 'unknown';

/**
 * How a playlist channel is bound to a guide channel. `manual` and `id` are
 * exact; `name` is only a hint and never makes a showing watchable.
 */
export type SportsBindingKind = 'manual' | 'id' | 'name';

/** One vote per match, from the showings on the user's exact channels. */
type SportsWatchCategory = 'live' | 'replay' | 'unknown' | 'unmatched';

/**
 * `confirmed` keeps matches that two different channel grids list at the
 * same time; `all` also keeps matches a single grid lists.
 */
export type SportsSelection = 'confirmed' | 'all';

export const SPORTS_GUIDE_MAX_SPAN_MS = 3 * 24 * 60 * 60 * 1000;
export const SPORTS_GUIDE_MAX_MATCHES = 400;

export interface ElectronBridgeSportsGuideRequest {
    /** Window start and end, in the provider's clock (display offset removed). */
    fromMs: number;
    toMs: number;
    /** Now, in the provider's clock. */
    nowMs: number;
    /** Limit availability to one playlist; absent means every playlist. */
    playlistId?: string;
    selection?: SportsSelection;
    /** Judge matches only by showings that have not ended yet. */
    remainingOnly?: boolean;
    /** Locked M3U group titles by playlist id, while the lock is active. */
    lockedM3uGroups?: Record<string, string[]>;
    /** The lock store is unreadable: bind no playlist channel at all. */
    withholdCatalog?: boolean;
    /** Skip the worker's short-lived scan cache. */
    refresh?: boolean;
    /** App language, for team and league names from the dictionary. */
    locale?: string;
    /** Optional filters applied before `SPORTS_GUIDE_MAX_MATCHES` truncation. */
    sport?: string;
    league?: string;
    query?: string;
    /** Keep only live showings or only replays. */
    air?: 'live' | 'replay';
    mineOnly?: boolean;
    follows?: SportsFollows;
    /** Display EPG offset in ms so pin date keys align with display day. */
    displayOffsetMs?: number;
}

/** A playlist channel that carries a showing. */
export interface SportsGuideChannelOption {
    playlistId: string;
    name: string;
    via: SportsBindingKind;
    /** M3U channel id or Xtream stream id, resolved by the regular player. */
    itemId?: string;
}

/** Why a showing got its state. Numbers are evidence for the explanation. */
export interface SportsGuideEvidence {
    state: SportsBroadcastState;
    reason: string;
    /** Start of the showing the reason refers to. */
    atMs?: number;
    channel?: string;
    count?: number;
    minutes?: number;
    short?: number;
    long?: number;
    repeats?: number;
    lead?: number;
}

/** One programme row of one guide channel. */
export interface SportsGuideShow {
    channel: string;
    /** Rank of the XMLTV source, for telling schedules apart. Not an address. */
    source: number;
    startMs: number;
    stopMs: number;
    title: string;
    /** The start of the programme description, as the guide wrote it. */
    description?: string;
    evidence?: SportsGuideEvidence;
    /** The two sides were read from the description, not the title. */
    pairFromDescription?: boolean;
    /** The source gave no end time; it is the next programme's start. */
    inferredStop?: boolean;
    options: SportsGuideChannelOption[];
}

/** Simultaneous shows of the match: one kick-off or one replay slot. */
export interface SportsGuideShowing {
    startMs: number;
    stopMs: number;
    state: SportsBroadcastState;
    /** Why this showing belongs to the match, when it is not the first. */
    joinReason?: string;
    /** Every show judged for the chosen playlist has ended. */
    ended?: boolean;
    shows: SportsGuideShow[];
}

/** An earlier listing of the same match whose time the guide disputes. */
interface SportsGuideDispute {
    /** The start the rest of the guide confirms. */
    atMs: number;
    startMs: number;
    stopMs: number;
    channels: string[];
    /** Other matches of these schedules whose times agree to the minute. */
    aligned?: number;
    compared?: number;
}

/**
 * One side of a match. `key` is stable across guide languages when the team
 * is in the dictionary (`Q…`), and the folded spelling (`n:…`) otherwise.
 */
interface SportsGuideSide {
    key: string;
    name: string;
}

/**
 * What the viewer follows on the Sports screen. Team and league keys come
 * from a guide answer; a pin names one match by its sides and day. Kept on
 * this device only.
 */
export interface SportsFollows {
    teams: readonly string[];
    leagues: readonly string[];
    pins: readonly string[];
}

/** A league from the team dictionary. */
interface SportsGuideLeague {
    key: string;
    name: string;
}

export interface SportsGuideMatch {
    id: string;
    title: string;
    sport: string;
    /** The two sides in title order; absent when the title has no pairing. */
    sides?: SportsGuideSide[];
    /** Known only when the dictionary has both sides in one league. */
    league?: SportsGuideLeague;
    /** Both sides were recognised in the team dictionary. */
    known?: boolean;
    watch: SportsWatchCategory;
    state: SportsBroadcastState;
    /** Start used for ordering: the best show, else the first listing. */
    startMs: number;
    /** The show that decided `state`, as `[showing, show]` indexes. */
    best?: [number, number];
    /** The verdict came from a refinement pass; explain it up front. */
    evidence?: SportsGuideEvidence;
    showings: SportsGuideShowing[];
    /** Other spellings of the same pairing joined into this match. */
    variants?: string[];
    /** Team names were matched across languages through other games. */
    translated?: boolean;
    dispute?: SportsGuideDispute;
    channels: number;
    sources: number;
}

export interface SportsGuidePlaylist {
    id: string;
    type: 'm3u' | 'xtream';
    /** Live channels of the playlist that were considered. */
    channels: number;
    /** Matches with an exact channel, and with a name hint only. */
    exact: number;
    suggested: number;
}

export interface SportsGuideResponse {
    /** Programme rows of the window that were read. */
    rows: number;
    guideSources: number;
    guideChannels: number;
    /** The selection that was applied; widened when nothing was confirmed. */
    selection: SportsSelection;
    confirmedCount: number;
    allCount: number;
    playlists: SportsGuidePlaylist[];
    /** Stalker portals have no saved live catalog to bind. */
    stalkerPlaylists: number;
    matches: SportsGuideMatch[];
    totals: Record<SportsWatchCategory, number>;
    /** More matches than `SPORTS_GUIDE_MAX_MATCHES` were found. */
    truncated: boolean;
    /** Capped or filtered answers only: menu counts across the whole day. */
    facets?: {
        scopedCount: number;
        sports: { sport: string; count: number }[];
        leagues: { key: string; name: string; count: number }[];
        /** Behind each side of "All, Live, Replays", whichever is chosen. */
        air: { all: number; live: number; replay: number };
    };
    /** Team dictionary in use: its build date and number of teams. */
    dictionary?: { built: string; teams: number };
}
