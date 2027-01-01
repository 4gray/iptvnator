import type { SportsHit, SportsWindow } from './sports.types';
import { groupBy } from './compat';
import { fixtureView } from './fixtures';
import { compatible } from './live-profile';

const minute = 60000,
    hour = 60 * minute;
const direct = (r) => r.field === 'title' && !r.borrowed;
const measured = (r) => direct(r) && !r.inferred;
const explicit = (r) => direct(r) && r.broadcast?.state === 'live';
const distinct = (a, b) =>
    a.ch.channel !== b.ch.channel && a.ch.name !== b.ch.name;
const count = (list, fn) => new Set(list.map(fn)).size;

// Separate sources may carry one and the same day's grid, even when their
// XMLTV identifiers differ and their older listings were entirely different.
function duplicateDay(early) {
    const first = early[0];
    if (
        count(early, (r) => r.ch.source) < 2 ||
        !early.every(
            (r) =>
                measured(r) &&
                first.start === r.start &&
                first.stop === r.stop &&
                first.title === r.title
        )
    )
        return;
    const date = new Date(first.start).toDateString();
    const grids = early.map(
        (r) =>
            new Map(
                [...r.ch.slots].filter(
                    ([start]) => new Date(start).toDateString() === date
                )
            )
    );
    const base = grids[0];
    if (base.size < 8 || grids.some((grid) => grid.size !== base.size)) return;
    for (const [start, slot] of base) {
        if (
            !slot?.listing ||
            grids.some(
                (grid) =>
                    grid.get(start)?.stop !== slot.stop ||
                    grid.get(start)?.listing !== slot.listing
            )
        )
            return;
    }
    return base.size;
}

// Only compare distinct fixtures with a unique explicit start. A missing
// XMLTV stop needs an independently measured simulcast. Duplicate feeds
// carrying the same game at the same time count as one observation.
function compareHistory(early, all, byKey, reference) {
    const first = early[0],
        offsets = new Map();
    const observations = early.map(() => new Map());
    const own = (r) => early.some((e) => !distinct(r, e));
    let previous;
    for (const r of all) {
        if (
            !early.some((e) => e.ch.ref === r.ch.ref) ||
            !measured(r) ||
            r.sport !== first.sport ||
            r.key === first.key ||
            r.stop > first.start ||
            first.start - r.start > 168 * hour ||
            !(explicit(r) || /^[\p{Sm}\p{So}]\s/u.test(r.title.trim()))
        )
            continue;
        const peers = byKey
            .get(r.key)
            .filter(
                (x) =>
                    !own(x) &&
                    x.start < first.start &&
                    Math.abs(x.start - r.start) <= 6 * hour &&
                    compatible([x, r])
            );
        const times = new Set<number>(
            peers
                .filter(
                    (p) =>
                        explicit(p) &&
                        (!p.inferred ||
                            peers.some(
                                (x) =>
                                    measured(x) &&
                                    x.start === p.start &&
                                    distinct(x, p)
                            ))
                )
                .map((p) => p.start)
        );
        if (times.size !== 1) continue;
        const [start] = times;
        const delta = (start - r.start) / minute;
        const slot = r.key + '@' + r.start;
        offsets.set(slot, delta);
        observations[early.findIndex((e) => e.ch.ref === r.ch.ref)].set(
            slot,
            delta
        );
        if (
            r.stop === first.start &&
            delta === 0 &&
            peers.some(
                (p) =>
                    p.ch.ref === reference.ch.ref &&
                    explicit(p) &&
                    p.start === r.start &&
                    p.stop === first.start
            )
        )
            previous = r.start;
    }
    if (previous === undefined || offsets.size < 3) return;
    const aligned = [...offsets.values()].filter((d) => d === 0).length;
    if (aligned < offsets.size * 0.8) return;
    const feeds = observations.map((series) => ({
        compared: series.size,
        aligned: [...series.values()].filter((d) => d === 0).length,
    }));
    if (feeds.some((f) => !f.compared || f.aligned < f.compared * 0.8)) return;
    return { previous, aligned, compared: offsets.size, feeds };
}

// This is an association for review, never a clock correction. The earlier
// window remains separate from the playable schedule and channel counts.
/** The single corroborated LIVE start that follows the early listing. */
function laterLive(early: SportsHit[], byKey: Map<string, SportsHit[]>) {
    const first = early[0];
    const same = byKey
        .get(first.key)
        .filter(
            (r) =>
                direct(r) &&
                compatible([...early, r]) &&
                Math.abs(first.start - r.start) <= 6 * hour
        );
    const overlapping = same.some(
        (r) =>
            !early.includes(r) && r.start < first.stop && r.stop > first.start
    );
    if (overlapping) return;
    const starts = same.filter(explicit);
    if (count(starts, (r) => r.start) !== 1) return;
    const live = starts[0];
    const follows =
        live &&
        live.start > first.stop &&
        live.start - first.stop <= hour &&
        early.every((r) => distinct(live, r));
    return follows ? live : undefined;
}

/** Independent measured shows of the later game, or null if too few. */
function corroboration(early: SportsHit[], rows: SportsHit[], live: SportsHit) {
    const first = early[0];
    const simultaneous = rows.filter(
        (r) =>
            r.start === live.start &&
            measured(r) &&
            r.stop - r.start >= 90 * minute &&
            early.every((e) => distinct(e, r))
    );
    const sameTitle = simultaneous.some(
        (r) =>
            r.key === first.key &&
            r.sign.title === first.sign.title &&
            distinct(r, live)
    );
    const enough =
        compatible([...early, ...rows]) &&
        sameTitle &&
        count(simultaneous, (r) => r.ch.source) >= 2 &&
        count(simultaneous, (r) => r.ch.channel) >= 3;
    return enough ? simultaneous : null;
}

// The reference channel also explicitly schedules a different game in the
// disputed slot, immediately before the corroborated LIVE.
function otherGameBefore(
    first: SportsHit,
    live: SportsHit,
    all: SportsHit[],
    byKey: Map<string, SportsHit[]>
) {
    const fills = (r: SportsHit) =>
        r.start === first.start && r.stop === live.start;
    const other = all.find(
        (r) =>
            r.ch.ref === live.ch.ref &&
            explicit(r) &&
            r.sport === first.sport &&
            r.pair !== first.pair &&
            fills(r)
    );
    if (!other) return false;
    return (
        !other.inferred ||
        byKey
            .get(other.key)
            .some((r) => measured(r) && distinct(r, other) && fills(r))
    );
}

const undecidedLong = (early: SportsHit[]) =>
    early.every(
        (r) =>
            r.broadcast.state === 'unknown' && r.stop - r.start >= 90 * minute
    );

export function timeConflicts(
    groups: SportsWindow[],
    context: SportsHit[],
    events,
    fixtures,
    signals
) {
    const candidates = new Set<number>(
        signals
            .filter((s) => s.broadcast.reason === 'laterKickoff')
            .map((s) => s.index)
    );
    if (!candidates.size) return [];
    const owners = new Map();
    for (const f of fixtures) for (const p of f.parts) owners.set(p.index, f);
    const all = groups.flat().concat(context);
    const byKey = groupBy(all, (r) => r.key);
    const indices = new Map<SportsHit, number>();
    groups.forEach((g, i) => g.forEach((r) => indices.set(r, i)));
    const links = [];
    for (const index of candidates) {
        if (owners.has(index)) continue;
        const early = groups[index];
        const identical = duplicateDay(early);
        if (!identical || !undecidedLong(early)) continue;
        const live = laterLive(early, byKey);
        const owner = live && owners.get(indices.get(live));
        if (!owner) continue;
        const rows = owner.parts.flatMap((p) => groups[p.index]);
        const simultaneous = corroboration(early, rows, live);
        if (!simultaneous || !otherGameBefore(early[0], live, all, byKey))
            continue;
        const comparison = compareHistory(early, all, byKey, live);
        if (!comparison) continue;
        const { id } = fixtureView([...owner.parts, { index }], rows, events);
        links.push({
            index,
            target: owner.id,
            id,
            at: live.start,
            identical,
            channels: count(simultaneous, (r) => r.ch.channel),
            ...comparison,
        });
    }
    // Never pick one of two possible disputed windows for the same card.
    return links.filter((a) =>
        links.every((b) => a === b || a.target !== b.target)
    );
}
