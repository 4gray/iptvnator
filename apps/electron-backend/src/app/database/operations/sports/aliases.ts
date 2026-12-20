import type { SportsWindow } from './sports.types';
import { isDisjoint } from './compat';
import { fixtureView } from './fixtures';
import { STUDIO_LEAD } from './match';
import { sameOpponents, teamPair } from './team-names';

const minute = 60000;

function anchor(row, first) {
    if (
        row.borrowed ||
        row.field !== 'title' ||
        row.stop - row.start < 60 * minute
    )
        return false;
    // A missing stop cannot be our only evidence. Require an explicit LIVE
    // and a measured slot on a second channel at the same start.
    return (
        !row.inferred ||
        (row.broadcast.state === 'live' &&
            first.some(
                (other) =>
                    !other.inferred &&
                    other.start === row.start &&
                    concurrent(row, other)
            ))
    );
}

function candidate(parts, groups: SportsWindow[]) {
    const first = groups[parts[0].index];
    const rows = parts.flatMap(({ index }) => groups[index]);
    const anchors = first.filter((r) => anchor(r, first));
    if (
        !anchors.length ||
        first.some((r) => r.kind === 'repeat' || r.kind === 'olderDate')
    )
        return;
    const hit = anchors[0];
    const states = new Set(first.map((r) => r.broadcast.state));
    if (first.some((r) => r.broadcast.reason === 'conflict')) return;
    return {
        parts,
        rows,
        anchors,
        pair: hit.pair,
        teams: teamPair(hit.teams),
        start: first[0].start,
        scope: hit.sport + '|' + hit.identity.split('|')[1],
        live: states.has('live') || states.has('likelyLive'),
        replay: states.has('replay') || states.has('likelyReplay'),
        peers: new Set(),
    };
}

function concurrent(a, b) {
    if (a.ch.channel === b.ch.channel) return false;
    const overlap = Math.min(a.stop, b.stop) - Math.max(a.start, b.start);
    const lead = Math.abs(a.start - b.start);
    if (lead <= 15 * minute)
        return overlap >= 0.75 * Math.max(a.stop - a.start, b.stop - b.start);
    // A channel that opens with its studio lists the same game earlier and
    // ends with everyone else. The shorter slot must lie inside the longer.
    return (
        lead <= STUDIO_LEAD &&
        Math.abs(a.stop - b.stop) <= 15 * minute &&
        overlap >= 0.9 * Math.min(a.stop - a.start, b.stop - b.start)
    );
}

function connects(a, b) {
    if (
        a.scope !== b.scope ||
        a.pair === b.pair ||
        (a.live && b.replay) ||
        (b.live && a.replay)
    )
        return false;
    if (!sameOpponents(a.teams, b.teams)) return false;
    for (const field of ['date', 'number']) {
        const values = (c) =>
            new Set(c.rows.map((h) => h.sign[field]).filter(Boolean));
        const left = values(a),
            right = values(b);
        if (
            left.size &&
            right.size &&
            (left.size !== 1 || right.size !== 1 || isDisjoint(left, right))
        )
            return false;
    }
    return a.anchors.some((x) => b.anchors.some((y) => concurrent(x, y)));
}

// Compare only the opening windows of strict schedules. Keeping all edges
// until the end prevents a short city name picking one of two different clubs.
export function aliasFixtures(groups: SportsWindow[], fixtures, events) {
    const owners = new Map();
    for (const { parts } of fixtures)
        for (const part of parts) owners.set(part.index, parts);
    const candidates = [];
    for (const index of groups.keys()) {
        const parts = owners.get(index) ?? [{ index }];
        if (index !== parts[0].index) continue;
        const current = candidate(parts, groups);
        if (!current) continue;
        for (let j = candidates.length - 1; j >= 0; j--) {
            const previous = candidates[j];
            if (current.start - previous.start > STUDIO_LEAD) break;
            if (!connects(current, previous)) continue;
            current.peers.add(previous);
            previous.peers.add(current);
        }
        candidates.push(current);
    }
    const used = new Set(),
        merged = [];
    for (const card of candidates) {
        if (!card.peers.size || used.has(card.parts[0].index)) continue;
        const family = [card, ...card.peers];
        // Every member needs the very same neighbours. Never infer A = C
        // from two acceptable comparisons A = B and B = C.
        if (
            !family.every(
                (c) =>
                    c.peers.size === family.length - 1 &&
                    family.every((other) => other === c || c.peers.has(other))
            )
        )
            continue;
        const parts = family
            .flatMap((c, member) => c.parts.map((p) => ({ ...p, member })))
            .sort((a, b) => a.index - b.index);
        const rows = family.flatMap((c) => c.rows);
        if (
            Math.max(...rows.map((r) => r.start)) - card.start >=
            24 * 60 * minute
        )
            continue;
        merged.push(fixtureView(parts, rows, events));
        for (const { index } of parts) used.add(index);
    }
    return merged.concat(fixtures.filter((f) => !used.has(f.parts[0].index)));
}
