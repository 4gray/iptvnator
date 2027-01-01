import type { SportsHit } from './sports.types';
import { findLast } from './compat';
const hour = 3600000;
const duration = (h) => h.stop - h.start;
const direct = (h) => !h.borrowed && h.field !== 'description';
const same = (a, b) => a.ch.ref === b.ch.ref && a.sign.title === b.sign.title;
const live = (h) => h.broadcast?.state === 'live';

function evidence(state, reason, ref) {
    return {
        state,
        reason,
        refined: true,
        at: ref.start,
        channel: ref.ch.display,
        source: ref.ch.source,
    };
}

// Several feeds, or several channels starting together, still count as one
// showing. Input rows have already been sorted by the classifier.
function separate(rows) {
    let last;
    return rows.filter((h) => {
        if (last && (h.start < last.stop || h.start - last.start < 1.5 * hour))
            return false;
        last = h;
        return true;
    });
}

function replay(group: SportsHit[], prior: SportsHit[]) {
    const anchors = group.filter(direct);
    const copies = prior.filter(
        (p) => direct(p) && anchors.some((h) => same(h, p))
    );
    if (!copies.length) return;
    const numbered = findLast(copies, (p) =>
        anchors.some(
            (h) =>
                same(p, h) &&
                ((p.sign.number && p.sign.number === h.sign.number) ||
                    (p.sign.date && p.sign.date === h.sign.date))
        )
    );
    if (numbered) return evidence('likelyReplay', 'sameEpisode', numbered);

    // A pair can play again within the week. Require one original LIVE,
    // then at least three distinct repeats matching the current guide text.
    const originals = separate(prior.filter(live));
    if (originals.length !== 1) return;
    const original = originals[0];
    const titles = new Set(anchors.map((h) => h.sign.title));
    const repeats = separate(
        prior.filter(
            (p) =>
                p.start >= original.stop &&
                direct(p) &&
                !live(p) &&
                titles.has(p.sign.title)
        )
    );
    if (repeats.length >= 3 && copies.some((p) => p.start >= original.stop))
        return evidence('likelyReplay', 'repeatRun', original);
}

function simultaneous(group, others, grid) {
    const candidates = group.filter(
        (h) =>
            direct(h) &&
            !h.inferred &&
            duration(h) >= hour &&
            h.ch.earliest <= h.start - 24 * hour
    );
    if (candidates.length < 2) return;
    const independent = (a, b) =>
        a.ch.channel !== b.ch.channel &&
        a.ch.name !== b.ch.name &&
        grid(a.ch, b.ch) === 'different';
    for (const a of candidates)
        for (const b of candidates) {
            if (!independent(a, b) || a.sign.title === b.sign.title) continue;
            const cross = a.ch.source !== b.ch.source;
            const delta = Math.abs(duration(a) - duration(b));
            if (cross && delta >= 10 * 60000) {
                const third = candidates.find(
                    (c) => independent(a, c) && independent(b, c)
                );
                if (third) return evidence('likelyLive', 'threeGrids', a);
                if (
                    Math.abs(a.start - b.start) >= 5 * 60000 &&
                    Math.abs(a.stop - b.stop) >= 5 * 60000
                )
                    return evidence('likelyLive', 'staggered', a);
            }
            // Two independently scheduled channels within a single feed may
            // also carry a first showing before the very same listing repeats.
            if (!cross) {
                const later = others.find(
                    (h) =>
                        h.start >= a.stop &&
                        h.start - a.start <= 18 * hour &&
                        direct(h) &&
                        same(h, a) &&
                        !live(h)
                );
                if (later)
                    return evidence('likelyLive', 'twoThenRepeat', later);
            }
        }
}

// Only refine unresolved, tightly overlapping windows. The original pass
// retains exclusive ownership of direct programme links and explicit labels.
export function refineGroup(group, others, nearbyGrid) {
    if (group.length < 2 || !group.some((h) => h.broadcast.state === 'unknown'))
        return;
    if (
        group.some(
            (h) =>
                ![
                    'insufficient',
                    'otherGame',
                    'sameListing',
                    'earlierLive',
                ].includes(h.broadcast.reason)
        )
    )
        return;
    const fields = ['number', 'date'];
    const codes = fields.map(
        (field) => new Set(group.map((h) => h.sign[field]).filter(Boolean))
    );
    if (codes.some((values) => values.size > 1)) return;
    const first = group[0];
    const last = group.at(-1);
    if (
        last.start - first.start > 15 * 60000 ||
        Math.min(...group.map((h) => h.stop)) - last.start <
            0.75 * Math.max(...group.map(duration))
    )
        return;
    if (
        others.some(
            (p) =>
                live(p) &&
                p.start >= first.start &&
                p.start - last.start <= 18 * hour
        )
    )
        return;
    const history = others.filter(
        (p) =>
            !p.borrowed &&
            p.start < first.start &&
            last.start - p.start <= 168 * hour
    );
    const prior = history.filter(
        (p) =>
            p.stop <= first.start &&
            first.start - p.start >= 1.5 * hour &&
            fields.every(
                (field, i) =>
                    !p.sign[field] ||
                    !codes[i].size ||
                    codes[i].has(p.sign[field])
            )
    );
    let result;
    if (prior.length) {
        if (
            !group.every((h) =>
                ['otherGame', 'sameListing', 'earlierLive'].includes(
                    h.broadcast.reason
                )
            )
        )
            return;
        result = replay(group, prior);
    } else if (
        !history.length &&
        group.every((h) => h.broadcast.reason === 'insufficient')
    ) {
        result = simultaneous(group, others, nearbyGrid(first.start));
    }
    if (!result) return;
    for (const h of group) {
        if (h.broadcast.state === 'unknown' && !h.borrowed)
            h.broadcast = result;
    }
}
