import type {
    SportsDb,
    SportsGuideChannel,
    SportsHit,
    SportsProgrammeRow,
    SportsVerdict,
    SportsWindow,
} from './sports.types';
import { findLast, groupBy } from './compat';
// Classify scheduled showings after matching. These signals must not change
// event identity, group membership, schedule comparison or saved reviews.
import { detect, liveHint, resolveUnknownSports } from './match';
import { gridRelation, hasDifferentGrid } from './measure';
import { refineGroup } from './patterns';

const hour = 3600000,
    week = 7 * 24 * hour,
    closeWindow = 18 * hour;
const extraLive =
    /(?:прям(?:ий ефір|а трансляція)|(?<!\p{L})(?:наживо|en vivo|ao vivo|en directo|diretta|na żywo|canlı)(?!\p{L}))/iu;
const liveTag =
    /(?:^|[.!([]\s*)(?:live|direct|прямая трансляция|прямой эфир|прямий ефір|пряма трансляція)(?=$|[!.,:)\]])/iu;
const repeatTag =
    /(?:^|[.!([]\s*)(?:повтор(?:ная трансляция)?|в записи|запись|replay|re-live|recorded|wiederholung)(?=$|[!.,:)\]])/iu;
const negative =
    /(?:not live|не в прямом эфире|tape[- ]delay(?:ed)?|delayed broadcast|в записі|у записі)/iu;

function explicit(row) {
    if (row.kind === 'repeat' || negative.test(row.title))
        return {
            state: 'replay',
            reason:
                row.field === 'description' && repeatTag.test(row.description)
                    ? 'description'
                    : 'title',
        };
    const live = row.kind === 'markedLive' || extraLive.test(row.title);
    const replayField = repeatTag.test(row.category)
        ? 'category'
        : repeatTag.test(row.description)
          ? 'description'
          : null;
    if (
        (live || liveTag.test(row.category) || liveTag.test(row.description)) &&
        replayField
    )
        return { state: 'unknown', reason: 'conflict' };
    if (replayField) return { state: 'replay', reason: replayField };
    if (row.kind === 'olderDate')
        return { state: 'likelyReplay', reason: 'date' };
    if (live)
        return {
            state: 'live',
            reason:
                row.field === 'description' &&
                !liveHint.test(row.title) &&
                !extraLive.test(row.title)
                    ? 'description'
                    : 'title',
        };
    if (liveTag.test(row.category))
        return { state: 'live', reason: 'category' };
    if (liveTag.test(row.description))
        return { state: 'live', reason: 'description' };
}

function signature(h) {
    const text = h.title.toLowerCase().normalize('NFKC');
    const number =
        text.match(
            /(?:\b(?:game|matchday|round|leg)\b|тур|игра|матч|раунд)\s*№?\s*(\d{1,3})(?!\d)/u
        )?.[1] ??
        text.match(
            /(\d{1,3})\s*(?:-?[йя]|[а-я]+)?\s*(?:тур|игра|матч|раунд)(?!\p{L})/u
        )?.[1];
    const date = text.match(
        /\b(?:\d{4}[-/.]\d\d[-/.]\d\d|\d\d?[-/.]\d\d?[-/.](?:\d{4}|\d\d))\b/u
    )?.[0];
    const title = text
        .replace(
            /\blive\b|прямая трансляция|прямой эфир|пряма трансляція|прямий ефір/gu,
            ''
        )
        .replace(/[^\p{L}\d]/gu, '');
    return { number, date, title };
}

export function prepare(hit) {
    hit.sign = signature(hit);
    hit.broadcast = explicit(hit);
}
// Ancillary evidence only. A closing parenthesis immediately before the
// dash gives us a boundary that a hyphen inside a team name cannot supply.
export function compactListing(programme, ch, inferred) {
    if (inferred || !/\)-(?=["«\p{L}])/u.test(programme.title)) return;
    const result = detect({
        ...programme,
        title: programme.title.replace(/\)-(?=["«\p{L}])/gu, ') - '),
        allowUnknown: false,
    });
    if (result.skip || result.field !== 'title') return;
    const hit = { ...programme, ...result, ch, inferred, compact: true };
    prepare(hit);
    return hit;
}
function compatible(a, b) {
    return ['number', 'date'].every(
        (key) => !a.sign[key] || !b.sign[key] || a.sign[key] === b.sign[key]
    );
}
function sameListing(a, b) {
    return a.ch.ref === b.ch.ref && a.sign.title === b.sign.title;
}

// Sports and match channels provide schedule context. Also look for explicit
// live titles elsewhere, e.g. a one-off match on a general-interest channel.
// Keep all these starts out of the selected window's counts and grid index.
/** String prefilter slack; the exact window is checked per row. */
const SLACK_MS = 48 * 3600000;

interface ContextState {
    channels: Map<number, SportsGuideChannel>;
    refs: Set<number>;
    expanded: Set<number>;
    identities: Set<string>;
    from: number;
    to: number;
    out: SportsHit[];
    pending: SportsHit[];
    hints: SportsHit[];
    profileRows: SportsHit[];
}

const taggedLive = (title: string) =>
    liveHint.test(title) || extraLive.test(title);

/** The context row as a programme on a known channel, or null. */
function contextProgramme(
    state: ContextState,
    r: SportsProgrammeRow,
    begin: number,
    end: number
) {
    const ch = state.channels.get(r.ref),
        start = Date.parse(r.start),
        stop = Date.parse(r.stop || r.next_start);
    const inside = Number.isFinite(start) && start >= begin && start < end;
    const timed = stop > start && !(r.stop === '' && stop - start > 6 * hour);
    if (!ch || !inside || !timed) return null;
    return {
        ch,
        programme: {
            title: r.title,
            start,
            stop,
            description: r.description ?? '',
            category: r.category ?? '',
            channelSport: ch.sport,
            allowUnknown: state.expanded.has(ch.ref),
        },
    };
}

type ContextRow = NonNullable<ReturnType<typeof contextProgramme>>;

// A later untagged copy can be on a channel with no recognized sports in the
// selection. Keep the original context boundary.
function outsideContext(state: ContextState, { ch, programme }: ContextRow) {
    return (
        programme.start >= state.to + closeWindow ||
        (!state.expanded.has(ch.ref) && !taggedLive(programme.title))
    );
}

function hintOutside(
    state: ContextState,
    { ch, programme }: ContextRow,
    hasStop: boolean
) {
    const long = programme.stop - programme.start >= 60 * 60000;
    if (!hasStop || ch.sport || !long) return;
    const match = detect({ ...programme, allowUnknown: true });
    if (!match.sport && state.identities.has(match.identity))
        state.hints.push({
            ...programme,
            ...match,
            ch,
            inferred: false,
        } as SportsHit);
}

function markStart(
    ch: SportsGuideChannel,
    start: number,
    profileOnly: boolean
) {
    if (profileOnly) {
        ch.profileStarts ??= new Set();
        ch.profileStarts.add(start);
        return;
    }
    ch.earliest = Math.min(ch.earliest ?? Infinity, start);
    ch.contextStarts ??= new Set();
    ch.contextStarts.add(start);
}

function takeContext(state: ContextState, row: ContextRow, inferred: boolean) {
    const { ch, programme } = row;
    const profileOnly = !state.refs.has(ch.ref) && !taggedLive(programme.title);
    markStart(ch, programme.start, profileOnly);
    const result = detect(programme);
    if (result.skip === 'noPair') {
        const compact = compactListing(programme, ch, inferred);
        if (compact) state.hints.push(compact);
    }
    if (result.skip) return;
    const hit = { ...result, ...programme, ch, inferred } as SportsHit;
    if (!result.sport) {
        if (state.identities.has(hit.identity)) state.hints.push(hit);
        if (programme.start < state.from) state.pending.push(hit);
    } else if (profileOnly) {
        prepare(hit);
        state.profileRows.push(hit);
    } else state.out.push(hit);
}

export function contextRows(
    db: SportsDb,
    channels: Map<number, SportsGuideChannel>,
    hits: SportsHit[],
    from,
    to,
    profileRows: SportsHit[] = [],
    borrowed = [],
    hints: SportsHit[] = []
) {
    const refs = new Set(hits.map((h) => h.ch.ref));
    for (const ch of channels.values()) if (ch.sport) refs.add(ch.ref);
    if (!refs.size) return [];
    db.function('sports_live_title', { deterministic: true }, (title) =>
        Number(taggedLive(title))
    );
    const lookup =
        db.prepare(`SELECT c.rowid ref,p.start,p.stop,p.title,p.category,
        substr(p.description,1,160) description,
        CASE WHEN p.stop='' THEN (SELECT min(q.start) FROM epg_programs q
          WHERE q.channel_id=p.channel_id AND q.source_url=p.source_url AND q.start>p.start)
        END next_start
        FROM epg_channel_sources c JOIN epg_programs p
          ON p.channel_id=c.channel_id AND p.source_url=c.source_url
        WHERE (c.rowid IN (SELECT value FROM json_each(?)) OR sports_live_title(p.title))
        AND p.start>=? AND p.start<?`);
    const state: ContextState = {
        channels,
        refs,
        expanded: new Set([...refs, ...borrowed.map((h) => h.ch.ref)]),
        identities: new Set(hits.map((h) => h.identity)),
        from: +from,
        to: +to,
        out: [],
        pending: [],
        hints,
        profileRows,
    };
    const windows: [number, number, Iterable<number>][] = [
        [+from - week, +from, state.expanded],
        [+to, +to + 36 * hour, channels.keys()],
    ];
    for (const [begin, end, refsToRead] of windows) {
        for (const r of lookup.iterate(
            JSON.stringify([...refsToRead]),
            new Date(begin - SLACK_MS).toISOString(),
            new Date(end + SLACK_MS).toISOString()
        ) as Iterable<SportsProgrammeRow>) {
            const row = contextProgramme(state, r, begin, end);
            if (!row) continue;
            if (outsideContext(state, row)) hintOutside(state, row, !!r.stop);
            else takeContext(state, row, r.stop === '');
        }
    }
    // Only channel profiles may use these historical slots. They need a
    // simultaneous direct title and cannot be anchors for other matches.
    for (const row of resolveUnknownSports(
        state.out.concat(hits),
        state.pending
    )) {
        prepare(row);
        profileRows.push(row);
    }
    return state.out;
}

function overlaps(a, b) {
    return (
        a.ch.channel !== b.ch.channel &&
        compatible(a, b) &&
        Math.abs(a.start - b.start) <= 15 * 60000 &&
        Math.min(a.stop, b.stop) - Math.max(a.start, b.start) >=
            0.75 * Math.min(a.stop - a.start, b.stop - b.start)
    );
}
// Compare the same portion of each schedule even when the calendar selection
// changes. These context starts must never enter the original grid counts.
function nearbyGrid(start) {
    const schedules = new Map();
    function starts(ch) {
        if (!schedules.has(ch)) {
            const times = [...ch.slots.keys(), ...(ch.contextStarts ?? [])];
            schedules.set(
                ch,
                new Set(
                    times.filter(
                        (t) => t >= start - 36 * hour && t < start + closeWindow
                    )
                )
            );
        }
        return schedules.get(ch);
    }
    return (a, b) => gridRelation(starts(a), starts(b));
}

function assess(
    h: SportsHit,
    g: SportsHit[],
    index: Map<string, SportsHit[]>,
    links: Map<SportsHit, SportsHit>
): SportsVerdict {
    // Preserve exact row identity for fixture matching, outside the public DTO.
    function related(
        state: SportsVerdict['state'],
        reason: string,
        reference: SportsHit
    ): SportsVerdict {
        links.set(h, reference);
        return {
            state,
            reason,
            at: reference.start,
            channel: reference.ch.display,
            source: reference.ch.source,
        };
    }
    const concurrent = g.find(
        (a) => a.broadcast?.state === 'live' && overlaps(h, a)
    );
    const others = index.get(h.key) ?? [];
    const earlier = others.filter(
        (a) =>
            !a.borrowed &&
            a.stop <= h.start &&
            h.start - a.start >= 1.5 * hour &&
            h.start - a.start <= week &&
            compatible(h, a)
    );
    const recent = earlier.filter((a) => h.start - a.start <= closeWindow);
    const previousLive = findLast(
        earlier,
        (a) =>
            a.broadcast?.state === 'live' &&
            (h.start - a.start <= closeWindow ||
                (sameListing(h, a) && (h.sign.date || h.sign.number)))
    );
    const previous = findLast(recent, (a) => sameListing(a, h) && !a.borrowed);
    if (concurrent) {
        if (previousLive || previous)
            return { state: 'unknown', reason: 'conflict' };
        return related('likelyLive', 'parallel', concurrent);
    }
    if (previousLive)
        return related('likelyReplay', 'earlierLive', previousLive);
    // A shorter cut can precede the full game. A matching title alone
    // cannot explain a substantially longer slot across all recent guides.
    if (
        previous &&
        !h.sign.number &&
        !h.sign.date &&
        !h.inferred &&
        recent.every((a) => h.stop - h.start >= 1.5 * (a.stop - a.start))
    )
        return related('unknown', 'longerSlot', previous);
    if (previous) return related('likelyReplay', 'sameListing', previous);
    if (earlier.length) return related('unknown', 'otherGame', earlier.at(-1));

    // A first sighting alone is inconclusive. Require simultaneous independent
    // guides, enough earlier data and another identical slot on this channel.
    const later = others.find(
        (a) =>
            a.start >= h.stop &&
            a.start - h.start <= closeWindow &&
            sameListing(h, a) &&
            !a.borrowed &&
            a.broadcast?.state !== 'live'
    );
    if (
        later &&
        !h.borrowed &&
        h.ch.earliest <= h.start - 24 * hour &&
        hasDifferentGrid(
            g,
            nearbyGrid(h.start),
            (a, b) =>
                (a === h || b === h) &&
                a.ch.source !== b.ch.source &&
                !a.borrowed &&
                !b.borrowed &&
                a.title !== b.title &&
                overlaps(a, b)
        )
    )
        return related('likelyLive', 'parallelThenRepeat', later);
    return { state: 'unknown', reason: 'insufficient' };
}

export function classifyBroadcasts(
    groups: SportsWindow[],
    context: SportsHit[]
) {
    const links = new Map<SportsHit, SportsHit>();
    const all = groups.flat().concat(context);
    for (const h of all) prepare(h);
    const index = groupBy(
        all.sort((a, b) => a.start - b.start),
        (h) => h.key
    );
    for (const g of groups)
        for (const h of g) {
            if (!h.broadcast) h.broadcast = assess(h, g, index, links);
        }
    for (const group of groups)
        refineGroup(group, index.get(group[0].key), nearbyGrid);
    return links;
}
