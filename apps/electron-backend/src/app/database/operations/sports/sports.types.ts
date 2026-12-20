/**
 * Working shapes of the sports engine. They stay inside the read-only EPG
 * worker; the renderer only sees the DTOs in `@iptvnator/shared/interfaces`.
 *
 * Refinement passes attach their own evidence fields to a row or a verdict,
 * so both keep an open index signature instead of one union per pass.
 */
import type BetterSqlite3 from 'better-sqlite3';
import type {
    SportsBindingKind,
    SportsBroadcastState,
} from '@iptvnator/shared/interfaces';

export type SportsDb = BetterSqlite3.Database;

/** A playlist channel bound to a guide channel. */
export interface SportsChannelMatch {
    /** Playlist id. */
    playlist: string;
    name: string;
    via: SportsBindingKind;
    /** M3U channel id or Xtream stream id; never a stream address. */
    item?: string;
}

/** One programme start on a channel's full grid. */
export interface SportsSlot {
    stop: number;
    listing?: string;
    key?: string;
    title?: string;
}

/** One XMLTV channel of one source. Sources are dense ranks, never URLs. */
export interface SportsGuideChannel {
    ref: number;
    channel: number;
    source: number;
    name: string;
    display?: string;
    sport?: string;
    /** `null` marks a start the source lists twice. */
    slots: Map<number, SportsSlot | null>;
    earliest?: number;
    matches?: SportsChannelMatch[];
    contextStarts?: Set<number>;
    profileStarts?: Set<number>;
}

/** Why a showing is live, a replay or undecided. */
export interface SportsVerdict {
    state: SportsBroadcastState;
    reason: string;
    /** Start of the showing the verdict refers to. */
    at?: number;
    channel?: string;
    source?: number;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- evidence fields differ per refinement pass
    [evidence: string]: any;
}

/** A programme row recognised as a match between two sides. */
export interface SportsHit {
    start: number;
    stop: number;
    title: string;
    ch: SportsGuideChannel;
    inferred: boolean;
    sport?: string;
    key?: string;
    identity: string;
    pair: string;
    /** The two sides, as folded words. */
    teams: { words: string[]; cyrillic: boolean }[];
    kind: 'repeat' | 'olderDate' | 'markedLive' | 'unspecified';
    field: 'title' | 'description';
    category?: string;
    description?: string;
    /** A longer cut of the description, for display only. */
    detail?: string;
    borrowed?: boolean;
    /** Dictionary ids of the two sides, in title order. */
    known?: string[];
    /** Dictionary id of the league both sides share. */
    league?: string;
    broadcast?: SportsVerdict;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- prepared signatures and pass-local marks
    [extra: string]: any;
}

/** Simultaneous showings of one pairing. */
export type SportsWindow = SportsHit[];

/** Pairwise grid relation of two channels. */
export type SportsGridRelation = 'sparse' | 'equal' | 'similar' | 'different';
export type SportsGrid = (
    a: SportsGuideChannel,
    b: SportsGuideChannel
) => SportsGridRelation;

/** What the catalog step may read and must withhold. */
export interface SportsCatalogOptions {
    /** `false` only once main confirmed the parental lock is open. */
    lockActive?: boolean;
    /** Locked M3U group titles by playlist id. */
    lockedM3uGroups?: Record<string, string[]>;
    /** Bind no playlist channel at all. */
    withhold?: boolean;
}

/** Programme columns read by the window scan and the context scan. */
export interface SportsProgrammeRow {
    ref: number | null;
    start: string;
    stop: string;
    title: string;
    category: string | null;
    description: string | null;
    /** A longer cut of the description, for display only. */
    detail?: string | null;
    /** Next start on the channel, read only when the row has no stop. */
    next_start: string | null;
}

/** Counters of one window scan. */
export interface SportsScanStats {
    rows: number;
    invalid: number;
    missingStop: number;
    inferred: number;
    skipped: Record<string, number>;
    fields: Record<string, number>;
    kinds: Record<string, number>;
    sportFromAnotherChannel?: number;
    channels?: number;
    sources?: number;
}

/** What the detector made of one programme row. `skip` names why it is not a hit. */
export type SportsDetection = Partial<
    Pick<
        SportsHit,
        | 'key'
        | 'identity'
        | 'pair'
        | 'teams'
        | 'sport'
        | 'kind'
        | 'field'
        | 'known'
        | 'league'
    >
> & { skip?: string; live?: boolean };
