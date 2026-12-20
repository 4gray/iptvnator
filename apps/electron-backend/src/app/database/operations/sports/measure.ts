import type { SportsGrid, SportsGridRelation, SportsHit } from './sports.types';

// Compare complete start grids, including programmes the detector never sees
// as sport. Schedule overlap is a proxy for mirrors, never a channel ID.
function gridScore(a, b) {
    const small = a.size <= b.size ? a : b,
        large = small === a ? b : a;
    if (small.size < 8) return null;
    if (small.size < 0.8 * large.size) return 0;
    let shared = 0;
    for (const start of small.keys()) if (large.has(start)) shared++;
    return shared >= 8 ? shared / large.size : 0;
}
export function gridRelation(
    a: { size: number; has(start: number): boolean; keys(): Iterable<number> },
    b: { size: number; has(start: number): boolean; keys(): Iterable<number> }
): SportsGridRelation {
    const score = gridScore(a, b);
    if (score === null) return 'sparse';
    if (score === 1) return 'equal';
    return score >= 0.8 ? 'similar' : 'different';
}

export function gridIndex(): SportsGrid {
    const cache = new Map<string, SportsGridRelation>();
    return (a, b) => {
        const key = Math.min(a.ref, b.ref) + ':' + Math.max(a.ref, b.ref);
        if (!cache.has(key)) cache.set(key, gridRelation(a.slots, b.slots));
        return cache.get(key);
    };
}

function somePair(
    g: SportsHit[],
    rule: (x: SportsHit, y: SportsHit) => boolean
) {
    return g.some((x, i) =>
        g.some(
            (y, j) =>
                i < j &&
                x.ch.channel !== y.ch.channel &&
                x.ch.name !== y.ch.name &&
                rule(x, y)
        )
    );
}

export function hasDifferentGrid(
    g: SportsHit[],
    grid: SportsGrid,
    rule: (x: SportsHit, y: SportsHit) => boolean = () => true
) {
    return somePair(
        g,
        (x, y) => grid(x.ch, y.ch) === 'different' && rule(x, y)
    );
}
