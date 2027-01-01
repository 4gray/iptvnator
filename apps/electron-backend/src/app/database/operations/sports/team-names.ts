// Secondary comparison only. Keep token boundaries and exact event keys intact.
// An approximate spelling is never a team ID or a reason to link other games.
const clubWords = new Map([
    ['utd', 'united'],
    ['yunayted', 'united'],
    ['yunaited', 'united'],
    ['siti', 'city'],
]);
const generic = new Set(
    [
        'city',
        'united',
        'sporting',
        'athletic',
        'atletico',
        'real',
        'dynamo',
        'dinamo',
        'olympic',
        'rangers',
        'rovers',
        'central',
    ].map(sound)
);

function sound(word) {
    return (clubWords.get(word) ?? word)
        .replace(/^new/u, 'nyu')
        .replace(/^ju/u, 'yu')
        .replace(/^cha/u, 'sha')
        .replace(/kh|(?<=[ou])ch/gu, 'h')
        .replace(/c(?=[eiy])/gu, 's')
        .replace(/c(?!h)/gu, 'k')
        .replace(/stle$/u, 'sl')
        .replace(/ee/gu, 'i')
        .replace(/oo/gu, 'u')
        .replace(/ey|ai/gu, 'ei')
        .replace(/z(?=i)/gu, 'ts')
        .replace(/z$/u, 's')
        .replace(/([ln])y(?=[ao])/gu, '$1')
        .replace(/iya/gu, 'ia')
        .replace(/sie/gu, 'se')
        .replace(/([bcdfghjklmnpqrstvwxyz])\1+/gu, (run, ch, _, s) =>
            s.length > 4 ? ch : run
        )
        .replace(/(?<=[^aeiou])e$/u, '');
}

function team({ words, cyrillic }) {
    // Round labels can be captured before the first club in an EPG title.
    if (words.length > 1 && /^(?:hafta|spieltag|jornada|week)$/u.test(words[0]))
        words = words.slice(1);
    const spoken = words.map(sound);
    return {
        words: spoken,
        full: spoken.join(''),
        cyrillic,
        qualifier: words
            .filter((w) => /^(?:ii+|[bw]|reserves?|jr)$|\d/u.test(w))
            .join('/'),
    };
}

// Weak matches allow vowel shifts across alphabets. The other opponent must
// have a stronger match. A short name must cover whole words at one edge.
function strength(a, b) {
    if (a.qualifier !== b.qualifier) return 0;
    if (a.words.length > b.words.length) return strength(b, a);
    const trimmed = a.words.length !== b.words.length;
    if (a.full === b.full) return a.full.length >= 6 ? 3 : 2;
    if (trimmed && (a.full.length < 4 || generic.has(a.full))) return 0;
    const n = a.words.length;
    const forms = trimmed
        ? [b.words.slice(0, n).join(''), b.words.slice(-n).join('')]
        : [b.full];
    if (forms.includes(a.full)) return a.full.length >= 6 ? 3 : 2;
    // Some Cyrillic transcriptions render a foreign initial H as Г, others Х.
    if (
        !trimmed &&
        (a.cyrillic || b.cyrillic) &&
        a.words.every((s, i) => {
            const other = b.words[i];
            return (
                s === other ||
                (s.length >= 6 &&
                    /^[gh]/u.test(s) &&
                    /^[gh]/u.test(other) &&
                    s.slice(1) === other.slice(1))
            );
        })
    )
        return 2;
    if (a.cyrillic === b.cyrillic) return 0;
    return forms.some((s) => similar(a.full, s)) ? 1 : 0;
}

function similar(a, b) {
    if (
        Math.min(a.length, b.length) < 4 ||
        a[0] !== b[0] ||
        Math.abs(a.length - b.length) > 1
    )
        return false;
    const skeleton = (s) => s.replace(/[aeiouy]+/gu, '.');
    return skeleton(a) === skeleton(b);
}

export function teamPair(teams) {
    return teams.map(team);
}

// Supporting evidence from a different fixture only. A generic prefix or
// shared city cannot establish a correspondence between two clubs.
export function distinctWord(word) {
    return word.length >= 5 && !generic.has(sound(word));
}

export function corroboratesOpponent(a, b) {
    if (!strength(a, b)) return false;
    const x = a.words[0],
        y = b.words[0];
    return (
        distinctWord(x) &&
        (x === y ||
            (Math.min(x.length, y.length) >= 8 &&
                x.slice(0, 5) === y.slice(0, 5) &&
                similar(x, y)))
    );
}

export function sameOpponents([a, b], [x, y]) {
    // In a local derby a city alone may describe either opponent.
    if (strength(a, b) || strength(x, y)) return false;
    function aligned(left, right) {
        const first = strength(a, left);
        if (!first) return false;
        const second = strength(b, right);
        if (!second || first + second < 3) return false;
        const letters =
            Math.min(a.full.length, left.full.length) +
            Math.min(b.full.length, right.full.length);
        return letters >= (first + second < 4 ? 10 : 8);
    }
    // Both alignments working is itself ambiguous (e.g. two city variants).
    return aligned(x, y) !== aligned(y, x);
}
