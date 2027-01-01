import type { SportsHit, SportsWindow } from './sports.types';
import { groupBy } from './compat';
import { gridRelation } from './measure';
import { historyIndex } from './replay-history';

const minute = 60000,
    hour = 60 * minute,
    week = 168 * hour;
const length = (h) => (h.stop - h.start) / minute;
const live = (h) => h.broadcast?.state === 'live';
const negative = (h) =>
    ['replay', 'likelyReplay'].includes(h.broadcast?.state) ||
    h.broadcast?.reason === 'conflict';
const fresh = (h) =>
    h.broadcast?.state === 'unknown' &&
    ['insufficient', 'otherGame'].includes(h.broadcast.reason);
const separate = (a, b) =>
    a.ch.channel !== b.ch.channel && a.ch.name !== b.ch.name;
const differentPairs = (rows) => new Set(rows.map((r) => r.key)).size;

/** By title signature: one listing is compared with many others. */
const episodes = new WeakMap<object, ReturnType<typeof readEpisode>>();

// A round and a game within that round are independent identifiers. Never
// waive an unexplained number mismatch, even on a simultaneous LIVE feed.
export function episode(row) {
    let known = episodes.get(row.sign);
    if (!known) episodes.set(row.sign, (known = readEpisode(row)));
    return known;
}

function readEpisode(row) {
    const t = row.title.normalize('NFKC').toLowerCase();
    const round =
        t.match(
            /(?:\b(?:round|matchday)\b|тур|раунд)\s*№?\s*(\d{1,3})(?!\d)/u
        )?.[1] ??
        t.match(
            /(?<!\d)(\d{1,3})\s*(?:-?[йя])?\s*(?:тур|раунд)(?!\p{L})/u
        )?.[1];
    const game =
        t.match(
            /(?:\b(?:game|leg|match)\b|матч|игра)\s*№?\s*(\d{1,3})(?!\d)/u
        )?.[1] ??
        t.match(
            /(?<!\d)(\d{1,3})\s*(?:-?[йя])?\s*(?:матч|игра)(?!\p{L})/u
        )?.[1];
    return {
        round,
        game,
        date: row.sign.date,
        other: round || game ? undefined : row.sign.number,
    };
}
export function compatible(rows) {
    const values = rows.map(episode);
    return ['round', 'game', 'date', 'other'].every(
        (k) => new Set(values.map((x) => x[k]).filter(Boolean)).size <= 1
    );
}

function aligned(a, b) {
    return (
        separate(a, b) &&
        !b.borrowed &&
        b.field === 'title' &&
        (!b.inferred || live(b)) &&
        length(b) >= 90 &&
        Math.abs(a.start - b.start) <= 30 * minute &&
        Math.min(a.stop, b.stop) - Math.max(a.start, b.start) >=
            0.75 * minute * Math.min(length(a), length(b))
    );
}

export function pastStarts(ch, at) {
    return new Set(
        [
            ...(ch.contextStarts ?? []),
            ...(ch.profileStarts ?? []),
            ...ch.slots.keys(),
        ]
            .filter((t) => t >= at - week && t < at)
            .sort((a, b) => a - b)
    );
}

// Learn only from completed, measured windows for other opponents on exactly
// this feed. One kickoff counts once even when many feeds carry the match.
function sample(h, byChannel, byPair) {
    const rows = [];
    let end = -Infinity;
    for (const r of byChannel.get(h.ch.ref)) {
        if (
            r.sport !== h.sport ||
            r.key === h.key ||
            r.start < h.start - week ||
            r.stop > h.start ||
            r.inferred ||
            r.start < end ||
            r.field !== 'title' ||
            length(r) < 60 ||
            (r.borrowed && !h.borrowed)
        )
            continue;
        const others = byPair.get(r.key);
        const together = others.filter(
            (p) =>
                p.stop <= h.start &&
                aligned(r, p) &&
                Math.abs(r.start - p.start) <= 15 * minute &&
                compatible([r, p])
        );
        if (r.borrowed && !together.length) continue;
        const marked = live(r) || together.some(live);
        const seen = others.some(
            (p) =>
                !p.borrowed &&
                p.stop <= r.start &&
                r.start - p.start <= 24 * hour &&
                compatible([r, p])
        );
        rows.push({
            key: r.key,
            at: r.start,
            minutes: length(r),
            marked,
            parallel: !!together.length,
            repeat:
                negative(r) ||
                together.some((p) => p.broadcast?.state === 'replay') ||
                (!marked && seen),
        });
        end = r.stop;
    }
    return rows;
}

// A distinct long block only matters if the short block contains repeated
// games and most long ones have independent simultaneous coverage.
function splitLengths(rows, minutes) {
    const sorted = rows.slice().sort((a, b) => a.minutes - b.minutes);
    for (let i = 4; i <= sorted.length - 3; i++) {
        const short = sorted[i - 1].minutes,
            long = sorted[i].minutes;
        if (
            long - short < Math.max(30, short * 0.2) ||
            minutes < long ||
            minutes > sorted.at(-1).minutes
        )
            continue;
        const upper = sorted.slice(i),
            lower = sorted.slice(0, i);
        const repeats = lower.filter((r) => r.repeat).length;
        const corroborated = upper.filter((r) => r.parallel);
        if (
            repeats >= i * 0.6 &&
            !upper.some((r) => r.repeat) &&
            differentPairs(corroborated) >= 3 &&
            corroborated.length > upper.length / 2
        )
            return {
                reason: 'channelLong',
                short,
                long,
                count: corroborated.length,
                repeats,
            };
    }
}

function assess(h, peers, prior, rows, starts) {
    const minutes = length(h);
    const similar = rows.filter((r) => Math.abs(r.minutes - minutes) <= 5);
    if (similar.some((r) => r.repeat) || differentPairs(rows) < 3) return;
    if (
        prior.some(
            (p) =>
                p.sign.title === h.sign.title ||
                (h.start - p.start <= 24 * hour &&
                    (live(p) || length(p) >= minutes - 15))
        )
    )
        return;
    if (!h.borrowed) {
        const long = splitLengths(rows, minutes);
        if (long) return { ...long, peer: peers[0] };
    }
    if (prior.length) return;
    const marked = similar.filter((r) => r.marked);
    const confirmation =
        peers.find((p) => live(p)) ??
        peers.find((p) => Math.abs(length(p) - minutes) >= 10);
    if (
        !h.borrowed &&
        confirmation &&
        differentPairs(marked) >= (live(confirmation) ? 2 : 3)
    )
        return {
            reason: 'channelLive',
            count: marked.length,
            peer: confirmation,
        };

    const weekly = similar.find(
        (r) => r.at === h.start - week && r.minutes === minutes
    );
    if (!weekly || rows.some((r) => r.repeat)) return;
    if (h.borrowed) {
        const shared = similar.filter((r) => r.parallel);
        if (
            weekly.parallel &&
            differentPairs(shared) >= 3 &&
            peers.some((p) => p.start === h.start)
        )
            return {
                reason: 'channelWeeklyParallel',
                count: shared.length,
                peer: peers.find((p) => p.start === h.start),
            };
        return;
    }
    const times = [...starts, h.start];
    const breaks = times.filter(
        (t, i) => i && t - times[i - 1] >= 12 * hour
    ).length;
    const peer = peers.find(
        (p) =>
            p.start - h.start >= 5 * minute &&
            minutes - length(p) >= 10 &&
            Math.abs(p.stop - h.stop) <= 15 * minute
    );
    if (breaks >= 3 && peer)
        return {
            reason: 'channelWeekly',
            lead: (peer.start - h.start) / minute,
            count: breaks,
            peer,
        };
}

// Predictions are a removable overlay. They can never confirm other
// predictions, create a fixture link or upgrade a channel by association.
export function channelPredictions(
    groups: SportsWindow[],
    context: SportsHit[],
    extra = [],
    label = (x) => x,
    aliases = []
) {
    const all = groups
        .flat()
        .concat(context, extra)
        .sort((a, b) => a.start - b.start);
    const byChannel = groupBy(all, (h) => h.ch.ref);
    const byPair = groupBy(all, (h) => h.key);
    const related = historyIndex(groups, context, true);
    const changes = [],
        openings = new Map();
    for (const { parts } of aliases) {
        const first = parts.filter((p) => p.member !== undefined && !p.reason);
        const opening = first.flatMap((p) => groups[p.index]);
        for (const p of first) openings.set(p.index, opening);
    }
    for (const [index, group] of groups.entries()) {
        const g = openings.get(index) ?? group;
        if (
            g.length < 2 ||
            !g.some(fresh) ||
            g.some(negative) ||
            !compatible(g)
        )
            continue;
        const others = related(g);
        if (
            others.some(
                (p) =>
                    live(p) &&
                    p.start >= g[0].stop &&
                    p.start - g[0].start <= 18 * hour &&
                    compatible([...g, p])
            )
        )
            continue;
        const prior = others.filter(
            (p) =>
                !p.borrowed &&
                p.stop <= g[0].start &&
                g[0].start - p.start <= week &&
                compatible([...g, p])
        );
        for (const [row, h] of group.entries()) {
            if (
                !fresh(h) ||
                h.inferred ||
                h.field !== 'title' ||
                length(h) < 90
            )
                continue;
            const starts = pastStarts(h.ch, h.start);
            const peers = g.filter(
                (p) =>
                    aligned(h, p) &&
                    gridRelation(starts, pastStarts(p.ch, h.start)) ===
                        'different'
            );
            if (!peers.length) continue;
            const result = assess(
                h,
                peers,
                prior,
                sample(h, byChannel, byPair),
                starts
            );
            if (!result) continue;
            const { peer, ...details } = result;
            changes.push({
                index,
                row,
                alias: !group.includes(peer),
                broadcast: {
                    state: 'likelyLive',
                    profile: true,
                    ...details,
                    minutes: length(h),
                    at: peer.start,
                    source: peer.ch.source,
                    channel: label(peer.ch.display),
                },
            });
        }
    }
    return changes;
}
