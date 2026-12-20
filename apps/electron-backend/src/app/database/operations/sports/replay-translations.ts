import type { SportsHit, SportsWindow } from './sports.types';
import { prepare } from './broadcast';
import { fixtureView } from './fixtures';
import { compatible, pastStarts } from './live-profile';
import { gridRelation } from './measure';
import { corroboratesOpponent, distinctWord, teamPair } from './team-names';

const minute = 60000,
    hour = 60 * minute;
const near = (a, b) => Math.abs(a.start - b.start) <= 15 * minute;
const marked = (r) =>
    r.broadcast?.state === 'live' ||
    (!r.broadcast && /^[\p{Sm}\p{So}]\s/u.test(r.title.trim()));
const direct = (r) => r.field === 'title' && !r.borrowed;
const measured = (r) => !r.inferred && r.stop - r.start >= 90 * minute;
const division = (r) => r.identity.split('|')[1];
const lead = (t) => t.words[0];
const sound = (t) => lead(t).replaceAll('w', 'v');
const separate = (a, b) =>
    a.ch.channel !== b.ch.channel && a.ch.name !== b.ch.name;
function aligned(a, b) {
    return (
        near(a, b) &&
        separate(a, b) &&
        Math.min(a.stop, b.stop) - Math.max(a.start, b.start) >=
            0.75 * Math.max(a.stop - a.start, b.stop - b.start)
    );
}

function independent(a, b, at) {
    return (
        a.ch.source !== b.ch.source &&
        aligned(a, b) &&
        gridRelation(pastStarts(a.ch, at), pastStarts(b.ch, at)) === 'different'
    );
}

function clubs(r) {
    const names = teamPair(r.teams);
    return r.teams.map((t, i) => ({ ...t, name: names[i] }));
}
function sameClub(a, b) {
    return (
        a.cyrillic === b.cyrillic &&
        lead(a) === lead(b) &&
        a.name.qualifier === b.name.qualifier
    );
}

// Look up each side in OTHER fixtures. Never put an inferred translation
// into the alias index, or let one replay serve as evidence for another.
function comparisons(pair, rows) {
    const prior = [[], []];
    for (const row of rows) {
        const teams = clubs(row);
        if (teams.some((t) => t.cyrillic !== pair[0].cyrillic)) continue;
        for (const [i, team] of pair.entries()) {
            const j = teams.findIndex((t) => sameClub(t, team));
            if (j < 0) continue;
            const other = teams[1 - j];
            if (pair.some((t) => sound(t) === sound(other))) continue;
            prior[i].push({ row, opponent: other.name });
        }
    }
    return prior;
}

function witnesses(a, b, rows) {
    const left = clubs(a),
        right = clubs(b);
    if (
        [left, right].some(
            (pair) =>
                pair[0].cyrillic !== pair[1].cyrillic ||
                sound(pair[0]) === sound(pair[1]) ||
                !pair.every((t) => distinctWord(lead(t)))
        ) ||
        left[0].cyrillic === right[0].cyrillic
    )
        return;
    const at = Math.min(a.start, b.start);
    const earlier = rows.filter(
        (r) =>
            r.stop <= at && r.start >= Math.max(a.start, b.start) - 168 * hour
    );
    const x = comparisons(left, earlier),
        y = comparisons(right, earlier);
    // One distinctive club stem must also match directly across scripts.
    // Reject a split vote even if only one ordering works for both clubs.
    const proof = [];
    for (const i of [0, 1]) {
        const partners = [];
        for (const j of [0, 1]) {
            if (left[i].name.qualifier !== right[j].name.qualifier) continue;
            const game = x[i].find((p) =>
                y[j].some(
                    (q) =>
                        independent(p.row, q.row, at) &&
                        compatible([p.row, q.row]) &&
                        corroboratesOpponent(p.opponent, q.opponent)
                )
            );
            if (game) partners.push({ j, game });
        }
        if (partners.length !== 1) return;
        proof.push(partners[0]);
    }
    const [p, q] = proof;
    if (
        p.j === q.j ||
        !proof.some(({ j }, i) => sound(left[i]) === sound(right[j])) ||
        Math.abs(p.game.row.start - q.game.row.start) < 90 * minute ||
        p.game.opponent.full === q.game.opponent.full
    )
        return;
    return proof.map(({ game }) => game.row.start).sort((x, y) => x - y);
}

// Resolve the exact earlier transmission cited by the learned return signal.
// Untyped history is ancillary only and never contributes a playable row.
function reference(group, at, hints: SportsHit[]) {
    const possible = hints.filter(
        (h) =>
            h.identity === group[0].identity &&
            (!h.sport || h.sport === group[0].sport) &&
            direct(h) &&
            measured(h) &&
            h.stop <= group[0].start
    );
    let ref;
    for (const hint of possible) {
        const row = { ...hint };
        prepare(row);
        if (
            marked(row) &&
            group.some(
                (r) =>
                    r.ch.ref === row.ch.ref && r.sign.title === row.sign.title
            )
        ) {
            if (Math.abs(row.start - at) > 15 * minute) return;
            if (row.start === at) ref = row;
        }
    }
    return ref;
}

function compare(f, groups: SportsWindow[], events, group, ref, history) {
    const items = f.parts.flatMap((p) => events[p.index].rows);
    if (
        !items.every((r) =>
            ['likelyReplay', 'replay'].includes(r.broadcast?.state)
        )
    )
        return;
    const rows = f.parts.flatMap((p) => groups[p.index]);
    const first = Math.min(...rows.map((r) => r.start), group[0].start);
    const all = [...rows, ...group];
    if (
        all.some(
            (r) =>
                r.sport !== group[0].sport ||
                division(r) !== division(ref) ||
                r.start <= ref.stop ||
                r.start - ref.start > 48 * hour
        )
    )
        return;
    const keys = new Set(rows.map((r) => r.key));
    const anchors = history.filter(
        (r) => keys.has(r.key) && r.broadcast?.state === 'live'
    );
    const live = anchors.find(
        (r) =>
            near(r, ref) &&
            r.stop <= first &&
            items.some(
                (p) =>
                    ['historyLive', 'earlierLive'].includes(
                        p.broadcast.reason
                    ) && p.broadcast.at === r.start
            )
    );
    if (
        !live ||
        !separate(live, ref) ||
        !compatible([...all, ref, live]) ||
        anchors.some((r) => !near(r, live))
    )
        return;
    const timed = history.filter(measured);
    const simultaneous = timed.filter(
        (r) =>
            near(r, live) &&
            aligned(ref, r) &&
            compatible([...all, ref, live, r])
    );
    const confirmed = simultaneous.filter((r) => r.key === live.key);
    if (
        !confirmed.some((a) =>
            confirmed.some((b) => independent(a, b, ref.start))
        )
    )
        return;
    const pair = clubs(ref);
    if (
        !simultaneous.some((r) =>
            pair.every((t) => clubs(r).some((u) => sameClub(t, u)))
        )
    )
        return;
    const previous = witnesses(ref, live, timed);
    if (previous) return { at: ref.start, live: live.start, previous };
}

export function replayTranslations(
    groups: SportsWindow[],
    context: SportsHit[],
    hints: SportsHit[],
    { events, fixtures }
) {
    const owned = new Set(fixtures.flatMap((f) => f.parts.map((p) => p.index)));
    const active = new Set(
        groups
            .flat()
            .filter((r) => r.broadcast?.state === 'live')
            .map((r) => r.key)
    );
    const edges = [];
    for (const [index, group] of groups.entries()) {
        if (
            owned.has(index) ||
            group[0].sport !== 'soccer' ||
            active.has(group[0].key)
        )
            continue;
        const rows = events[index].rows;
        const at = rows[0].broadcast?.at;
        if (
            !rows.every(
                (r) =>
                    r.broadcast?.reason === 'symbolReturn' &&
                    r.broadcast.state === 'likelyReplay' &&
                    r.broadcast.at === at
            )
        )
            continue;
        const ref = reference(group, at, hints);
        if (!ref) continue;
        const history = context.filter(
            (r) =>
                r.sport === group[0].sport &&
                division(r) === division(ref) &&
                direct(r) &&
                marked(r)
        );
        if (history.some((r) => r.key === group[0].key && !near(r, ref)))
            continue;
        for (const f of fixtures) {
            if (f.parts.some((p) => active.has(groups[p.index][0].key)))
                continue;
            const translation = compare(f, groups, events, group, ref, history);
            if (translation) edges.push({ index, f, translation });
        }
    }
    // Mutual uniqueness, no ranking or transitive joins.
    return edges
        .filter(
            (e) =>
                !edges.some(
                    (k) => e !== k && (k.index === e.index || k.f === e.f)
                )
        )
        .map(({ index, f, translation }) => {
            const parts = [
                ...f.parts,
                { index, reason: 'translatedReplay' },
            ].sort((a, b) => a.index - b.index);
            return {
                target: f.id,
                translation,
                ...fixtureView(
                    parts,
                    parts.flatMap((p) => groups[p.index]),
                    events
                ),
            };
        });
}
