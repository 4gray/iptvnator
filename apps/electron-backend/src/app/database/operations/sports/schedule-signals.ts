import type { SportsHit, SportsWindow } from './sports.types';
import { groupBy } from './compat';
import { prepare } from './broadcast';
import { compatible, pastStarts } from './live-profile';
import { gridRelation } from './measure';
import { replayPattern } from './replay-patterns';

const minute = 60000,
    hour = 60 * minute,
    week = 168 * hour;
const prefix = (r) => r.title.trim().match(/^([\p{Sm}\p{So}])\s/u)?.[1];
const live = (r) => r.broadcast?.state === 'live';
const length = (r) => (r.stop - r.start) / minute;
const direct = (r) => r.field === 'title' && !r.borrowed;
const measured = (r) => r.field === 'title' && !r.inferred;
const uncertain = (r) =>
    r.broadcast?.state === 'unknown' &&
    ['insufficient', 'otherGame'].includes(r.broadcast.reason);
const distinct = (a, b) =>
    a.ch.channel !== b.ch.channel && a.ch.name !== b.ch.name;

// A prefix can mean something entirely different on another feed. Check it
// against explicit LIVE in other channels for this sport, excluding this pair.
function learnSymbol(row, byFeed, byKey) {
    const symbol = prefix(row);
    if (!symbol) return;
    const positive = new Set(),
        negative = new Set(),
        plainReplays = new Set();
    for (const p of byFeed.get(row.ch.source) ?? []) {
        if (
            p.sport !== row.sport ||
            p.key === row.key ||
            !direct(p) ||
            p.stop > row.start ||
            p.start < row.start - week
        )
            continue;
        if (prefix(p) !== symbol) {
            if (
                !prefix(p) &&
                byKey
                    .get(p.key)
                    .some(
                        (q) =>
                            live(q) &&
                            direct(q) &&
                            q.stop <= p.start &&
                            p.start - q.start <= 18 * hour
                    )
            )
                plainReplays.add(p.key);
            continue;
        }
        const refs = byKey
            .get(p.key)
            .filter(
                (r) =>
                    direct(r) &&
                    live(r) &&
                    r.stop <= row.start &&
                    distinct(r, p)
            );
        if (refs.some((r) => Math.abs(r.start - p.start) <= 15 * minute))
            positive.add(p.key);
        else if (
            p.broadcast?.state === 'replay' ||
            refs.some(
                (r) => r.stop <= p.start && p.start - r.start <= 18 * hour
            )
        )
            negative.add(p.key);
    }
    // Missing labels are not negatives. Require evidence for both classes
    // and a low contamination rate among the independently labelled games.
    if (
        positive.size >= 10 &&
        plainReplays.size >= 10 &&
        positive.size > 9 * negative.size
    )
        return positive.size;
}

function symbolLive(g, previous, following, learn) {
    if (
        previous.length ||
        !g.some(direct) ||
        g.some(
            (r) =>
                !uncertain(r) ||
                !measured(r) ||
                length(r) < 90 ||
                r.start !== g[0].start ||
                r.stop !== g[0].stop
        )
    )
        return;
    const later = following.filter(
        (p) =>
            !prefix(p) &&
            p.kind === 'unspecified' &&
            (!p.broadcast || uncertain(p)) &&
            length(p) >= 90 &&
            length(p) <= length(g[0]) + 10 &&
            g.every((r) => distinct(r, p))
    );
    const copy = later.find((a) =>
        later.some((b) => b.start >= a.stop && distinct(a, b))
    );
    if (!copy) return;
    const marked = g.filter((r) => prefix(r) && learn(r));
    const supported = marked.filter((r) =>
        marked.some(
            (p) =>
                p.ch.source !== r.ch.source &&
                prefix(p) === prefix(r) &&
                distinct(r, p) &&
                gridRelation(
                    pastStarts(p.ch, r.start),
                    pastStarts(r.ch, r.start)
                ) === 'different'
        )
    );
    if (supported.length >= 2)
        return {
            reason: 'symbolLive',
            state: 'likelyLive',
            ref: copy,
            targets: supported,
            count: Math.min(...supported.map(learn)),
        };
}

function returned(g, previous, following, learn) {
    for (const r of g) {
        if (!measured(r) || prefix(r)) continue;
        const matches = (p) =>
            p.ch.ref === r.ch.ref && p.sign.title === r.sign.title;
        const first = previous.find(
            (p) =>
                matches(p) &&
                prefix(p) &&
                length(p) >= length(r) + 15 &&
                learn({ ...p, sport: r.sport, key: r.key })
        );
        if (
            first &&
            following.some(
                (p) => matches(p) && !prefix(p) && length(p) <= length(r)
            )
        )
            return { reason: 'symbolReturn', ref: first };
    }
}

// The original scan owns event identity. Ancillary titles do not create
// cards, playlist links or LIVE anchors for subsequent classification.
export function scheduleSignals(
    groups: SportsWindow[],
    context: SportsHit[],
    hints: SportsHit[] = [],
    label = (x) => x
) {
    const all = groups
        .flat()
        .concat(context)
        .sort((a, b) => a.start - b.start);
    const byFeed = groupBy(all, (r) => r.ch.source),
        byKey = groupBy(all, (r) => r.key);
    const byChannel = groupBy(all, (r) => r.ch.ref);
    const extra = groupBy(
        hints.filter(measured).map((h) => {
            const row = { ...h };
            prepare(row);
            return row;
        }),
        (r) => r.identity
    );
    const learned = new Map();
    function learn(r) {
        if (!learned.has(r)) learned.set(r, learnSymbol(r, byFeed, byKey));
        return learned.get(r);
    }
    const changes = [];
    for (const [index, g] of groups.entries()) {
        const first = g[0];
        if (
            g.length < 2 ||
            !g.some(direct) ||
            !compatible(g) ||
            g.some(
                (r) => !uncertain(r) || r.field !== 'title' || length(r) < 60
            )
        )
            continue;
        const other = byKey
            .get(first.key)
            .filter((p) => !g.includes(p) && direct(p));
        const nearby = other.filter(
            (p) =>
                p.start >= first.start - week &&
                p.start <= first.start + 36 * hour &&
                compatible([...g, p])
        );
        const end = Math.max(...g.map((r) => r.stop));
        const laterLive = nearby.find(
            (p) =>
                live(p) && p.start >= end && p.start - first.start <= 6 * hour
        );
        const loose = (extra.get(first.identity) ?? []).filter(
            (p) =>
                (!p.sport || p.sport === first.sport) &&
                p.start >= first.start - week &&
                p.start <= first.start + 36 * hour &&
                compatible([...g, p])
        );
        const rows = nearby.concat(loose).sort((a, b) => a.start - b.start);
        const previous = rows.filter(
            (p) => measured(p) && p.stop <= first.start
        );
        const following = rows.filter((p) => measured(p) && p.start >= end);
        let result;
        if (laterLive) {
            result = {
                reason: 'laterKickoff',
                state: 'unknown',
                ref: laterLive,
                count: Math.round((laterLive.start - end) / minute),
            };
        } else {
            if (
                rows.some(
                    (p) =>
                        live(p) &&
                        p.stop > first.start &&
                        p.start - first.start <= 18 * hour
                )
            )
                continue;
            const compact = previous.find(
                (p) =>
                    p.compact &&
                    live(p) &&
                    first.start - p.start <= 18 * hour &&
                    length(p) >= Math.max(...g.map(length)) &&
                    previous.some(
                        (x) =>
                            direct(x) &&
                            !x.compact &&
                            distinct(x, p) &&
                            Math.abs(x.start - p.start) <= 15 * minute &&
                            length(x) >= 90
                    )
            );
            if (compact) result = { reason: 'compactLive', ref: compact };
            else
                result =
                    returned(g, previous, following, learn) ??
                    (rows.some(live)
                        ? undefined
                        : symbolLive(g, previous, following, learn)) ??
                    replayPattern(g, previous, following, {
                        byChannel,
                        byKey,
                        prefix,
                    });
        }
        if (!result) continue;
        const {
            reason,
            state = 'likelyReplay',
            ref,
            targets = g,
            count,
        } = result;
        for (const [row, h] of g.entries()) {
            if (!targets.includes(h)) continue;
            changes.push({
                index,
                row,
                broadcast: {
                    state,
                    reason,
                    signal: true,
                    count,
                    at: ref.start,
                    source: ref.ch.source,
                    channel: label(ref.ch.display),
                },
            });
        }
    }
    return changes;
}
