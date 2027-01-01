import type { SportsHit } from './sports.types';
import { findLast } from './compat';
import { episode, compatible } from './live-profile';

const minute = 60000,
    hour = 60 * minute,
    day = 24 * hour;
const length = (r) => (r.stop - r.start) / minute;
const live = (r) => r.broadcast?.state === 'live';
const count = (rows) => new Set(rows.map((r) => r.key)).size;
const direct = (r) => r.field === 'title' && !r.borrowed && !r.inferred;
const sameTitle = (a, b) => a.sign.title === b.sign.title;
function competition(r) {
    const t = r.title.toLowerCase();
    const prefix = t.split(
        /(?<!\p{L})(?:тур|раунд|round|matchday)\s*\d+|\d+\s*-?й?\s*(?:тур|раунд)(?!\p{L})/u
    );
    if (prefix.length !== 2) return;
    return prefix[0].replace(/[^\p{L}]/gu, '');
}

// A fixed daily run moving through successive rounds of one competition,
// with several of the same programmes returning later on their original day.
function daily(r, prior, marked) {
    const tournament = competition(r),
        round = episode(r).round;
    if (!round || !tournament || tournament.length < 10) return;
    const series = prior.filter((p) => competition(p) === tournament);
    if (series.some(marked)) return;
    const days = [];
    for (let t = r.start - day; t >= r.start - 7 * day; t -= day) {
        const p = series.find((x) => x.start === t);
        if (!p) break;
        days.unshift(p);
    }
    if (days.length < 5 || count(days) !== days.length) return;
    const rounds = [...days, r].map((p) => Number(episode(p).round));
    if (
        new Set(rounds).size < 3 ||
        rounds.some(
            (n, i) => !n || (i && (n < rounds[i - 1] || n > rounds[i - 1] + 1))
        )
    )
        return;
    const copies = days.filter((p) =>
        series.some(
            (x) =>
                x.key === p.key &&
                sameTitle(p, x) &&
                x.start >= p.stop &&
                x.start - p.start < day
        )
    );
    if (copies.length >= 2)
        return { reason: 'dailyRounds', ref: days.at(-1), count: days.length };
}

function shortened(g: SportsHit[], prior: SportsHit[]) {
    const span = Math.max(...g.map(length));
    const past = prior.filter(
        (p) =>
            direct(p) &&
            p.sport === g[0].sport &&
            g[0].start - p.start <= 24 * hour
    );
    const latest = findLast(
        past,
        (p) => length(p) >= span && g.some((h) => sameTitle(p, h))
    );
    if (!latest) return;
    const earlier = past.find(
        (p) =>
            p.stop <= latest.start &&
            length(p) >= span + 15 &&
            p.ch.channel !== latest.ch.channel
    );
    if (earlier && past.some((p) => p.stop <= earlier.start))
        return { reason: 'shorterEdition', ref: latest };
}

export function replayPattern(
    g,
    previous,
    following,
    { byChannel, byKey, prefix }
) {
    if (g.some((r) => prefix(r) || r.borrowed)) return;
    const shorter = shortened(g, previous);
    if (shorter) return shorter;
    const marked = (r) =>
        live(r) ||
        prefix(r) ||
        (byKey.get(r.key) ?? []).some(
            (p) => live(p) && Math.abs(p.start - r.start) <= 15 * minute
        );
    for (const r of g.filter(direct)) {
        const history = byChannel
            .get(r.ch.ref)
            .filter(
                (p) =>
                    direct(p) &&
                    p.key !== r.key &&
                    p.stop <= r.start &&
                    p.start >= r.start - 7 * day
            );
        const same = history.filter((p) => p.sport === r.sport);
        const run = daily(r, same, marked);
        if (run) return run;

        // Some feeds print dates on archive editions and omit them on LIVE.
        // The date itself can be today's date, so require a separate duration
        // difference for other games of this sport and a second dated title.
        const dates = history.filter((p) => p.sign.date);
        const old = dates.filter((p) => p.kind === 'olderDate');
        const originals = same.filter((p) => marked(p) && !p.sign.date);
        if (
            r.sign.date &&
            g.some(
                (p) =>
                    p.ch.channel !== r.ch.channel && p.sign.date === r.sign.date
            ) &&
            count(old) >= 6 &&
            old.length >= 0.8 * dates.length &&
            !dates.some(marked) &&
            count(originals) >= 3 &&
            originals.every((p) => length(p) >= length(r) + 15) &&
            same.some(
                (p) =>
                    p.sign.date &&
                    p.kind !== 'olderDate' &&
                    Math.abs(length(p) - length(r)) <= 10
            )
        )
            return {
                reason: 'datedEdition',
                ref: old.at(-1),
                count: old.length,
            };

        // A frequent rebroadcast slot needs actual earlier appearances of
        // other games and a later copy of the current match on this feed.
        const returned = following.find(
            (p) =>
                p.ch.ref === r.ch.ref &&
                sameTitle(r, p) &&
                length(p) <= length(r) &&
                p.start - r.start <= day
        );
        if (!returned) continue;
        const slots = same.filter((p) => Math.abs(length(r) - length(p)) <= 5);
        if (slots.length < 6 || slots.some(marked)) continue;
        const repeats = slots.filter((p) =>
            byKey
                .get(p.key)
                .some(
                    (x) =>
                        direct(x) &&
                        x.stop <= p.start &&
                        p.start - x.start <= 18 * hour &&
                        compatible([x, p])
                )
        );
        if (count(repeats) >= 3 && repeats.length >= 0.8 * slots.length)
            return {
                reason: 'frequentRepeat',
                ref: returned,
                count: repeats.length,
            };
    }
}
