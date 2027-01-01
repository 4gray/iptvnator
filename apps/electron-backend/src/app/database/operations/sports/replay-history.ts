import type { SportsHit, SportsWindow } from './sports.types';
import { findLast, groupBy } from './compat';
import { teamPair } from './team-names';

const minute = 60000;
const hour = 60 * minute;
const week = 168 * hour;
const duration = (r) => r.stop - r.start;
const isLive = (r) => r.broadcast?.state === 'live';
const anyLive = (r) => isLive(r) || r.broadcast?.state === 'likelyLive';
const direct = (r) =>
    !r.borrowed && !r.inferred && r.field === 'title' && duration(r) >= hour;
const primary = (r) =>
    direct(r) &&
    r.kind !== 'repeat' &&
    r.kind !== 'olderDate' &&
    r.broadcast?.reason !== 'conflict' &&
    r.broadcast?.state !== 'replay';
const channels = (rows) => new Set(rows.map((r) => r.ch.channel)).size;

// For disjoint times admit full phonetic forms only. A shortened name needs
// an independent simultaneous match in the existing fixture first.
export function historyIndex(
    groups: SportsWindow[],
    context: SportsHit[],
    aliases
) {
    const names = new Map();
    function key(r) {
        if (!aliases) return r.key;
        if (!names.has(r.key)) {
            const ids = teamPair(r.teams)
                .map((t) => t.full)
                .sort();
            names.set(
                r.key,
                [
                    r.sport,
                    ids.join('/'),
                    ...r.identity.split('|').slice(1),
                ].join('|')
            );
        }
        return names.get(r.key);
    }
    const all = groups
        .flat()
        .concat(context)
        .sort((a, b) => a.start - b.start || b.stop - a.stop);
    const byName = groupBy(all, key);
    return (rows) => {
        const keys = new Set(rows.filter(direct).map(key));
        const history = [...keys].flatMap((k) => byName.get(k));
        return keys.size <= 1
            ? history
            : history.sort((a, b) => a.start - b.start || b.stop - a.stop);
    };
}

// Count distinct non-overlapping starts, not copies of the same transmission.
function separate(rows) {
    const out = [];
    let end = -Infinity;
    for (const r of rows) {
        if (r.start >= end) {
            out.push(r);
            end = Math.max(r.stop, r.start + 90 * minute);
        }
    }
    return out;
}

export function compatible(rows) {
    return ['date', 'number'].every(
        (field) =>
            new Set(rows.map((r) => r.sign[field]).filter(Boolean)).size <= 1
    );
}

function confirmedOpening(prior, original, start, match, copy) {
    prior = prior.filter((r) => r.start >= original.start - 15 * minute);
    const repeats = prior.filter(
        (r) => r.start >= original.stop && !anyLive(r)
    );
    if (
        start - original.start <= 18 * hour &&
        prior.some(
            (r) => copy(r) && Math.abs(r.start - original.start) <= 15 * minute
        )
    )
        return { ref: original, reason: 'historyLive', origin: original };
    if (!prior.some(copy)) return;
    const recurring =
        separate(repeats).length >= 2 &&
        separate(prior.filter(match)).length >= 2;
    if (!recurring && separate(prior.filter(copy)).length < 2) return;
    return { ref: original, reason: 'historyRun', origin: original };
}

function unmarkedRun(prior, start, match, copy, span) {
    const copies = prior.filter(copy);
    if (!copies.length) return;
    const first = prior[0];
    const opening = prior.filter((r) => r.start - first.start <= 15 * minute);
    const shorter = span + 15 * minute <= Math.max(...opening.map(duration));
    if (channels(opening) < 2) return;
    const repeated = separate(prior.filter(match)).length >= 2;
    const shortened =
        shorter &&
        separate(prior).length >= 4 &&
        copies.some((r) => r.start >= first.stop);
    const sameDay =
        start - first.start < 24 * hour &&
        opening.some(copy) &&
        channels(opening.filter(match)) >= 2;
    if (
        !shortened &&
        !(repeated && (shorter || sameDay || separate(prior).length >= 3))
    )
        return;
    return { ref: copies.at(-1), reason: 'historyReturn' };
}

// Without a LIVE tag, require a tightly bounded sequence, with the same
// opponents in full. Shorter editions must recur on the original channels.
function shortRun(prior, timeline, start, span, own, match) {
    const first = prior[0];
    const age = start - first.start;
    if (age < 3 * hour || age > 18 * hour) return;
    const opening = prior.filter((r) => r.start - first.start <= 15 * minute);
    if (
        channels(opening) < 2 ||
        opening.some(
            (r) =>
                duration(r) < 90 * minute ||
                r.broadcast?.state === 'likelyReplay'
        )
    )
        return;
    const rest = timeline.filter(
        (r) =>
            primary(r) &&
            r.start >= first.start + 3 * hour &&
            r.start <= first.start + 18 * hour
    );
    if (separate(rest).length < 3 || !compatible([...rest, ...opening])) return;
    const returned = rest.some((r) =>
        own.some(
            (x) =>
                r.start >= x.stop &&
                x.ch.ref === r.ch.ref &&
                x.sign.title === r.sign.title
        )
    );
    if (
        !returned &&
        !opening.some((r) =>
            own.some(
                (x) => r.ch.ref === x.ch.ref && r.sign.title === x.sign.title
            )
        )
    )
        return;
    const cut =
        Math.max(span, ...rest.map(duration)) + 15 * minute <=
        Math.max(...opening.map(duration));
    if (!cut && !(returned && channels(opening) >= 3 && opening.some(match)))
        return;
    return {
        ref: first,
        reason: 'historySeries',
        origin: cut ? first : undefined,
    };
}

const blocksHistory = (r) =>
    anyLive(r) ||
    r.broadcast.reason === 'conflict' ||
    r.broadcast.reason === 'longerSlot' ||
    r.kind === 'olderDate' ||
    r.kind === 'repeat';

// The LIVE flag gives a start even when XMLTV omitted the end. Require a
// measured parallel broadcast to establish its length.
function afterOriginal(original, ctx) {
    const { opening, own, past, prior, start, span, match, copy } = ctx;
    const measured = prior.filter(
        (r) =>
            Math.abs(r.start - original.start) <= 15 * minute &&
            (!original.inferred || r.ch.channel !== original.ch.channel)
    );
    const usable =
        !original.borrowed &&
        measured.length &&
        compatible([...measured, original, ...opening]) &&
        span <= Math.max(...measured.map(duration)) + 15 * minute;
    if (!usable) return;
    const result = confirmedOpening(prior, original, start, match, copy);
    if (result) return result;
    // Missing ends can still document the same programme returning twice on
    // the same channel after a corroborated original.
    const returns = past.filter(
        (r) =>
            r.start >= original.stop &&
            !r.borrowed &&
            r.field === 'title' &&
            copy(r)
    );
    const run =
        measured.some(copy) &&
        separate(returns).length >= 2 &&
        compatible([...opening, ...returns]);
    if (run) return { ref: original, reason: 'historyRun', origin: original };
    // Existing repeat-run evidence can already identify the original.
    const known = own.some(
        (r) =>
            ['repeatRun', 'earlierLive'].includes(r.broadcast.reason) &&
            Math.abs(original.start - r.broadcast.at) <= 15 * minute
    );
    if (known)
        return { ref: original, reason: 'historyLive', origin: original };
}

function withoutOriginal(timeline, ctx) {
    const { own, prior, start, span, match, copy } = ctx;
    if (span > Math.max(...prior.map(duration)) + 15 * minute) return;
    if (
        own.some((r) => r.broadcast.reason === 'sameEpisode') &&
        separate(prior.filter(copy)).length >= 2
    )
        return { ref: findLast(prior, copy), reason: 'historyEpisode' };
    return (
        shortRun(prior, timeline, start, span, own, match) ??
        unmarkedRun(prior, start, match, copy, span)
    );
}

export function assessHistory(opening, index) {
    const own = opening.filter(direct);
    if (!own.length || !compatible(opening) || opening.some(blocksHistory))
        return;
    const start = opening[0].start;
    const span = Math.max(...own.map(duration));
    const timeline = index(opening).filter(
        (r) => r.start >= start - week && r.start <= start + 18 * hour
    );
    if (timeline.some((r) => anyLive(r) && r.stop > start)) return;
    const past = timeline.filter(
        (r) => r.stop <= start && start - r.start >= 90 * minute
    );
    const prior = past.filter(primary);
    if (!prior.length || !compatible([...opening, ...past])) return;
    const starts = past.filter(anyLive);
    if (starts.length && starts.at(-1).start - starts[0].start > 15 * minute)
        return;
    const original = past.find(isLive);
    const titles = opening.filter(
        (r) => !r.borrowed && r.field === 'title' && duration(r) >= hour
    );
    const match = (r) => titles.some((x) => x.sign.title === r.sign.title);
    const copy = (r) =>
        titles.some(
            (x) => x.sign.title === r.sign.title && x.ch.ref === r.ch.ref
        );
    const ctx = { opening, own, past, prior, start, span, match, copy };
    return original
        ? afterOriginal(original, ctx)
        : withoutOriginal(timeline, ctx);
}
