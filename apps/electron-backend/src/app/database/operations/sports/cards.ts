import { broadcastFor } from './coverage';

/** Decisions made after the first pass, laid over copies of their events. */
function overlaid(data, aliases, changes) {
    const events = data.events.slice();
    for (const { index, row, broadcast, alias } of changes) {
        const event = events[index];
        if (alias && !aliases) continue;
        if (event.rows[row].broadcast?.state !== 'unknown') continue;
        if (event === data.events[index])
            events[index] = { ...event, rows: event.rows.slice() };
        events[index].rows[row] = { ...event.rows[row], broadcast };
    }
    return events;
}

/** A listing that starts too early becomes a note on the later game. */
function withDisputes(data, events, fixtures) {
    const owned = new Set(fixtures.flatMap((f) => f.parts.map((p) => p.index)));
    const byTarget = new Map<string, any>(
        data.timing
            .filter(
                (t) =>
                    !owned.has(t.index) &&
                    events[t.index].rows.every(
                        (r) => r.broadcast?.reason === 'laterKickoff'
                    )
            )
            .map((t) => [t.target, t])
    );
    return fixtures.map((f) => {
        const link = byTarget.get(f.id);
        return link
            ? {
                  ...f,
                  id: link.id,
                  dispute: { ...link, event: events[link.index] },
              }
            : f;
    });
}

const laterChanges = (data, profiles, signals) => [
    ...(profiles ? (data.profiles ?? []) : []),
    ...(signals ? (data.signals ?? []) : []),
];

function translated(data, fixtures, merge) {
    if (!merge || !data.translations?.length) return fixtures;
    const merged = new Map(data.translations.map((f) => [f.target, f]));
    return fixtures.map((f) => merged.get(f.id) ?? f);
}

export function reviewSchedule(
    data,
    aliases,
    history,
    profiles?: boolean,
    signals?: boolean,
    timing?: boolean,
    translations?: boolean
) {
    const base = (aliases && data.aliasFixtures) || data.fixtures;
    const overlay = history && data.history?.[aliases ? 'aliases' : 'strict'];
    const changes = laterChanges(data, profiles, signals);
    if (!overlay && !changes.length)
        return { events: data.events, fixtures: base };
    const events = overlaid(data, aliases, [
        ...(overlay?.changes ?? []),
        ...changes,
    ]);
    const refined = !!(aliases && signals);
    const fixtures = translated(
        data,
        overlay?.fixtures ?? base,
        refined && overlay && profiles && translations
    );
    const disputes = refined && timing && data.timing?.length;
    return {
        events,
        fixtures: disputes ? withDisputes(data, events, fixtures) : fixtures,
    };
}

// Fold after filtering. The qualifying windows define membership. Evaluate
// playlist options separately once we have the entire schedule for each card.
export function matchCards(
    slots,
    {
        events,
        fixtures,
        aliasFixtures,
    }: { events: any[]; fixtures: any[]; aliasFixtures?: any[] },
    aliases = false
) {
    const selected = new Map<string, any>(slots.map((e) => [e.id, e]));
    const cards = [];
    for (const fixture of aliases && aliasFixtures ? aliasFixtures : fixtures) {
        const members = fixture.parts.map(({ index }) => events[index]);
        const included = members.map((e) => selected.get(e.id)).filter(Boolean);
        if (!included.length) continue;
        // A disputed listing is a note on the later game, never an extra
        // channel option. If the filter only selected the early listing, it
        // remains a standalone unknown with its original ID and times.
        if (fixture.dispute) selected.delete(fixture.dispute.event.id);
        const chosen = broadcastFor(
            { rows: included.flatMap((e) => e.air.rows) },
            '',
            'all'
        );
        const focus =
            included.find((e) => e.air.rows.includes(chosen.best)) ??
            included[0];
        const variants = new Map();
        const namesInScope = new Set();
        const series = new Set();
        const namedSeries = new Set();
        const parts = fixture.parts.map(
            ({ reason, member, historyGroup = 0 }, i) => {
                const e = members[i];
                const slot = selected.get(e.id);
                if (slot && reason !== 'translatedReplay')
                    series.add(historyGroup);
                if (member !== undefined) {
                    const key = historyGroup + '-' + member;
                    if (!variants.has(key)) variants.set(key, e.title);
                    if (slot) {
                        namesInScope.add(key);
                        namedSeries.add(historyGroup);
                    }
                }
                selected.delete(e.id);
                return {
                    ...e,
                    reason,
                    historyGroup,
                    inScope: !!slot,
                    air: slot?.air ?? broadcastFor(e, '', 'all'),
                };
            }
        );
        const rows = members.flatMap((e) => e.rows);
        cards.push({
            ...focus,
            id: fixture.id,
            dispute: fixture.dispute,
            translation: fixture.translation,
            count: fixture.count,
            sources: new Set(rows.map((r) => r.source)).size,
            spread: Math.max(...included.map((e) => e.spread)),
            rows,
            parts,
            focus,
            included: included.length,
            variants: [...variants.values()],
            removed: namesInScope.size - namedSeries.size,
            historyRemoved: Math.max(0, series.size - 1),
        });
    }
    return cards.concat([...selected.values()]);
}

// Two former unknown cards can share one result. Count the selected
// pre-merge schedules, including only evidence on the chosen playlist.
function resolvedCards(card, air) {
    const changed = new Set(air.rows.filter((r) => r.broadcast?.history));
    if (!changed.size) return 0;
    if (!card.parts) return 1;
    const members = new Set(
        card.parts.filter((p) => p.inScope).map((p) => p.historyGroup)
    );
    return new Set(
        card.parts
            .filter(
                (p) =>
                    members.has(p.historyGroup) &&
                    p.rows.some((r) => changed.has(r))
            )
            .map((p) => p.historyGroup)
    ).size;
}

const isLive = (r) => ['live', 'likelyLive'].includes(r.broadcast?.state);

/** What the chosen playlist can show of the card in the chosen time range. */
function cardAir(card, playlist, scope, now) {
    const air = broadcastFor(card, playlist, scope, now);
    if (air.rows.length || !card.dispute) return air;
    const early = broadcastFor(card.dispute.event, playlist, scope, now);
    return early.rows.length
        ? { ...early, best: undefined, state: 'unknown' }
        : air;
}

function watchOf(air) {
    if (!air.rows.length) return 'unmatched';
    if (['live', 'likelyLive'].includes(air.state)) return 'live';
    return air.state === 'unknown' ? 'unknown' : 'replay';
}

// Each refinement started as unknown. Count only decisions that actually
// changed for this playlist and this time range.
function cardFacts(card, air, watch) {
    const priorLive = air.rows.filter((r) => !r.broadcast?.signal && isLive(r));
    const signal = priorLive.length
        ? undefined
        : air.rows.find((r) => r.broadcast?.signal)?.broadcast;
    const profiled =
        priorLive.length > 0 && priorLive.every((r) => r.broadcast?.profile);
    const plainLive = (r) =>
        !r.broadcast?.refined &&
        !r.broadcast?.profile &&
        !r.broadcast?.signal &&
        isLive(r);
    const refinedRows =
        air.rows.some((r) => r.broadcast?.refined) &&
        (watch === 'replay' || (watch === 'live' && !air.rows.some(plainLive)));
    return {
        signal,
        profiled,
        wasUnknown: watch === 'unknown' || !!signal,
        refined: (signal && watch !== 'unknown') || profiled || refinedRows,
        previous: watch === 'replay' ? resolvedCards(card, air) : 0,
    };
}

// Keep every window visible. Prefer its mapped channel over a LIVE marker on
// a feed that the selected playlist cannot receive.
function scopedParts(card, playlist, scope, now) {
    return card.parts?.map((part) => {
        const option = broadcastFor(part, playlist, scope, now);
        if (option.rows.length) return { ...part, air: option };
        if (scope === 'remaining' && part.rows.every((r) => r.stop <= now))
            return { ...part, ended: true };
        return part;
    });
}

/** Counts the card for the research totals; false when a filter hides it. */
function admit(counts, facts, only) {
    const { profiled, refined, wasUnknown, previous } = facts;
    if (wasUnknown) counts.reviewCount++;
    if (profiled) counts.profileCount++;
    const historical = previous > 0;
    if (historical && (!only.refinedOnly || refined)) {
        counts.historyCount++;
        counts.resolved += previous;
    }
    if (only.historyOnly && !historical) return false;
    if (refined) counts.refinedCount++;
    else if (only.refinedOnly) return false;
    return (
        !(only.profileOnly && !profiled) && !(only.reviewOnly && !wasUnknown)
    );
}

// One vote per match. Only mapped channels supply evidence. An uncertain
// showing prevents "replay only", even if all other airings are repeats.
export function watchCards(
    cards,
    playlist,
    mode,
    now,
    refinedOnly = false,
    historyOnly = false,
    profileOnly = false,
    reviewOnly = false
) {
    const only = { refinedOnly, historyOnly, profileOnly, reviewOnly };
    const scope = ['now', 'later', 'past', 'remaining'].includes(mode)
        ? mode
        : 'exact';
    const totals = { live: 0, replay: 0, unknown: 0, unmatched: 0 };
    const results = [];
    const counts = {
        marked: 0,
        recorded: 0,
        refinedCount: 0,
        historyCount: 0,
        profileCount: 0,
        reviewCount: 0,
        resolved: 0,
    };
    for (const card of cards) {
        const air = cardAir(card, playlist, scope, now);
        if (!air.rows.length && scope !== 'exact') continue;
        const watch = watchOf(air);
        const facts = cardFacts(card, air, watch);
        const { signal, profiled, refined } = facts;
        const historical = facts.previous > 0;
        if (!admit(counts, facts, only)) continue;
        totals[watch]++;
        if (air.state === 'live') counts.marked++;
        if (air.state === 'replay') counts.recorded++;
        results.push({
            ...card,
            parts: scopedParts(card, playlist, scope, now),
            air,
            watch,
            refined,
            historical,
            profiled,
            signal,
            reviewOnly,
        });
    }
    return { results, totals, ...counts };
}

export const cardStart = (e) =>
    e.watch && e.air.best
        ? e.air.best.start
        : (e.dispute?.at ?? (e.focus ?? e).rows[0].start);

// Retain expanded schedules on the clock tick unless the actual selection changed.
export function sameResults(next, previous) {
    return (
        next.length === previous.length &&
        next.every((e, i) => {
            const before = previous[i];
            if (
                e.id !== before.id ||
                e.inScope !== before.inScope ||
                e.ended !== before.ended
            )
                return false;
            if (e.parts && !sameResults(e.parts, before.parts)) return false;
            return (
                e.air?.rows.length === before.air?.rows.length &&
                (!e.air || e.air.rows.every((r, j) => r === before.air.rows[j]))
            );
        })
    );
}
