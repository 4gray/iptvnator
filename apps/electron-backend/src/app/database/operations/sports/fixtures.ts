import type { SportsWindow } from './sports.types';
import { isDisjoint } from './compat';
import { createHash } from 'node:crypto';

const hour = 3600000;

function hints(rows, field) {
    return new Set(rows.map((r) => r.sign[field]).filter(Boolean));
}

function compatible(rows, next) {
    for (const field of ['number', 'date']) {
        const a = hints(rows, field);
        const b = hints(next, field);
        if (a.size && b.size && isDisjoint(a, b)) return false;
        // A historical listing needs the same date on both sides.
        if (
            field === 'date' &&
            (rows.some(historical) || next.some(historical)) &&
            (!a.size || !b.size)
        )
            return false;
    }
    return true;
}
const historical = (r) => r.kind === 'olderDate' || !r.key.endsWith('|');
const isLive = (r) => ['live', 'likelyLive'].includes(r.broadcast.state);

// A reference is an actual programme object, including when the guide
// supplied the original LIVE in the lookback period outside the calendar.
function linkedReason(rows, next, links) {
    let identical = 0;
    for (const r of next) {
        const why = r.broadcast.reason;
        const earlier = r.borrowed ? undefined : links.get(r);
        if (!earlier) continue;
        if (why === 'earlierLive') {
            if (rows.includes(earlier))
                return { reason: 'earlierLive', rank: 4 };
            const shared = rows.some(
                (h) => h.broadcast.reason === why && links.get(h) === earlier
            );
            if (shared) return { reason: 'sharedLive', rank: 3 };
        }
        if (why === 'sameListing' && rows.includes(earlier)) identical++;
    }
    const repeated = rows.some(
        (r) =>
            r.broadcast.reason === 'parallelThenRepeat' &&
            next.includes(links.get(r))
    );
    if (identical || repeated)
        return { reason: 'sameListing', rank: 2, identical };
}

const sameEdition = (h, r) =>
    r.ch.ref === h.ch.ref ||
    (r.sign.date && r.sign.date === h.sign.date) ||
    (r.sign.number && r.sign.number === h.sign.number);

// Explicit repeats have a separate airing key. The same participants alone
// never link two unmarked slots on different channels.
function explicitReason(rows, next) {
    for (const h of rows) {
        if (h.borrowed) continue;
        for (const r of next) {
            const follows =
                !r.borrowed &&
                r.broadcast.state === 'replay' &&
                h.stop <= r.start &&
                r.start - h.start <= 18 * hour;
            if (!follows) continue;
            if (h.broadcast.state === 'live')
                return { reason: 'explicitAfterLive', rank: 1 };
            if (sameEdition(h, r)) return { reason: 'explicitReplay', rank: 1 };
        }
    }
}

function reason(
    rows,
    next,
    links
): { reason: string; rank: number; identical?: number } | undefined {
    if (!compatible(rows, next)) return;
    return linkedReason(rows, next, links) ?? explicitReason(rows, next);
}

// The input is the chronological output of groupMatches. Preserve every slot
// and its review ID. Never bridge a new live start or chain repeats indefinitely.
export function fixtures(groups: SportsWindow[], links, events) {
    const pending = new Map();
    const cards = [];
    for (const [index, next] of groups.entries()) {
        const first = next[0];
        const key = first.key.split('|', 3).join('|');
        const candidates = next.some(isLive)
            ? []
            : (pending.get(key) ?? []).filter(
                  (c) => first.start - c.rows[0].start < 24 * hour
              );
        pending.set(key, candidates);
        // Intervening ambiguous slots should neither break an exact link nor
        // join two cards. Leave a tie between plausible origins unresolved.
        const compare = (a, b) =>
            b.rank - a.rank || (b.identical ?? 0) - (a.identical ?? 0);
        const [best, second] = candidates
            .map((card) => ({ card, ...reason(card.rows, next, links) }))
            .filter((m) => m.reason)
            .sort(compare);
        if (best && (!second || compare(best, second) !== 0)) {
            best.card.parts.push({ index, reason: best.reason });
            best.card.rows.push(...next);
        } else {
            const card = { parts: [{ index }], rows: [...next] };
            candidates.push(card);
            cards.push(card);
        }
    }
    return cards
        .filter((c) => c.parts.length > 1)
        .map(({ parts, rows }) => fixtureView(parts, rows, events));
}

export function fixtureView(parts, rows, events) {
    return {
        parts,
        count: new Set(rows.map((h) => h.ch.channel)).size,
        id: createHash('sha256')
            .update(
                'fixture-v1:' +
                    parts
                        .map(({ index }) => events[index].id)
                        .sort()
                        .join(':')
            )
            .digest('hex')
            .slice(0, 32),
    };
}
