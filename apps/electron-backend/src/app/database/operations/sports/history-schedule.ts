import type { SportsHit, SportsWindow } from './sports.types';
import { fixtureView } from './fixtures';
import { assessHistory, compatible, historyIndex } from './replay-history';

const uncertain = (r) =>
    r.broadcast.state === 'unknown' &&
    ['insufficient', 'otherGame'].includes(r.broadcast.reason);
const recorded = (r) => ['replay', 'likelyReplay'].includes(r.broadcast.state);

// Only an identical reference row can connect different schedules. A chain
// of inferred replays must never manufacture a new historical anchor.
function joinedFixture(cards, events) {
    if (cards.length < 2 || !cards.some((c) => c.changed)) return;
    const rows = cards.flatMap((c) => c.rows);
    if (!compatible(rows)) return;
    const parts = cards
        .flatMap(({ parts }, i) =>
            parts.map((p, j) => ({
                ...p,
                historyGroup: i,
                reason: i && !j ? 'historyOrigin' : p.reason,
            }))
        )
        .sort((a, b) => a.index - b.index);
    return fixtureView(parts, rows, events);
}

// Return a sparse overlay. The original classifications and fingerprints
// remain available for side-by-side checks and are never fed back as history.
export function historySchedule(
    groups: SportsWindow[],
    context: SportsHit[],
    fixtures,
    events,
    aliases,
    label
) {
    const byTime = historyIndex(groups, context, aliases);
    const owners = new Map();
    for (const f of fixtures)
        for (const p of f.parts) owners.set(p.index, f.parts);
    const changes = [],
        byOrigin = new Map();
    for (const index of groups.keys()) {
        const parts = owners.get(index) ?? [{ index }];
        if (parts[0].index !== index) continue;
        const first = parts.filter((p) => !p.reason);
        const opening = first
            .flatMap((p) => groups[p.index])
            .sort((a, b) => a.start - b.start);
        if (
            !opening.some(uncertain) &&
            !opening.some((r) =>
                ['earlierLive', 'repeatRun'].includes(r.broadcast.reason)
            )
        )
            continue;
        const rows = parts.flatMap((p) => groups[p.index]);
        if (
            !compatible(rows) ||
            rows.some((r) => ['live', 'likelyLive'].includes(r.broadcast.state))
        )
            continue;
        const result = assessHistory(opening, byTime);
        if (!result) continue;
        const { ref, reason, origin } = result as {
            ref: SportsHit;
            reason: string;
            origin?: SportsHit;
        };
        const updated = new Set();
        for (const p of first) {
            for (const [i, row] of groups[p.index].entries()) {
                if (!uncertain(row)) continue;
                updated.add(row);
                changes.push({
                    index: p.index,
                    row: i,
                    broadcast: {
                        state: 'likelyReplay',
                        reason,
                        history: true,
                        at: ref.start,
                        source: ref.ch.source,
                        channel: label(ref.ch.display),
                    },
                });
            }
        }
        if (!origin) continue;
        if (!rows.every((r) => recorded(r) || updated.has(r))) continue;
        if (!byOrigin.has(origin)) byOrigin.set(origin, []);
        byOrigin.get(origin).push({ parts, rows, changed: updated.size > 0 });
    }
    const joined = [],
        used = new Set();
    for (const cards of byOrigin.values()) {
        const merged = joinedFixture(cards, events);
        if (!merged) continue;
        joined.push(merged);
        for (const p of merged.parts) used.add(p.index);
    }
    return {
        changes,
        fixtures: joined.concat(
            fixtures.filter((f) => !used.has(f.parts[0].index))
        ),
    };
}
