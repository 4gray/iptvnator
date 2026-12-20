/**
 * Team dictionary of the sports engine: the same club under its names in
 * the app's languages, with its sport and leagues. The data is a Wikidata
 * (CC0) snapshot built by `tools/sports/build-team-dictionary.mjs`; nothing
 * is fetched at run time.
 *
 * The dictionary only adds evidence. A pair it cannot resolve keeps the
 * transcription rules of `team-names.ts`.
 */

/**
 * `[id, sport, leagues, names, other spellings, prominence]`. A name is
 * keyed by the languages that use it, comma separated (`"ru,uk"`); a
 * language without a name of its own reads the English one.
 */
export type TeamRecord = [
    string,
    string,
    string[],
    Record<string, string>,
    string[],
    number?,
];

export interface TeamDictionaryData {
    source: string;
    built: string;
    leagues: Record<string, Record<string, string>>;
    teams: TeamRecord[];
}

export interface KnownTeam {
    id: string;
    sport: string;
    leagues: string[];
    names: Record<string, string>;
    weight: number;
}

export interface KnownPair {
    teams: [KnownTeam, KnownTeam];
    /** The one league both sides play in, when there is exactly one. */
    league?: string;
}

export interface TeamIndex {
    built: string;
    size: number;
    resolve(sides: string[][], sport?: string): KnownPair | undefined;
    team(id: string): KnownTeam | undefined;
    teamName(id: string, locale: string): string | undefined;
    leagueName(id: string, locale: string): string | undefined;
}

// Legal forms and founding years that guides leave out.
const affix =
    /^(?:[acfs]c|afc|cfc|ssc|ss|as|fk|sk|bk|hc|rc|rcd|cd|ud|sd|ca|cf|sv|bsc|vfb|vfl|tsg|tsv|club|calcio|de|del|pfk|khk|[a-z]|\d{1,4})$/u;

/** Spellings to look a side up by: as written, then without club affixes. */
export function teamKeys(words: string[]): string[] {
    const full = words.join('');
    const bare = words.filter((word) => !affix.test(word)).join('');
    return bare.length >= 4 && bare !== full ? [full, bare] : [full];
}

// Legal forms around a club name, as a headline would drop them.
const formal =
    /^(?:(?:\p{Lu}\.){2,4}|\p{Lu}{0,2}FC|[ACS]C|CF|AS|SS|SSC|FK|SK|BK|HC|JK|RC|RCD|CD|UD|SV|BSC|VfB|VfL|TSG|TSV|ФК|ХК|БК|ПФК|\d\.|\d{4})$/u;

/** "1. FC Union Berlin" → "Union Berlin"; a bare legal form stays as is. */
export function displayName(name: string): string {
    const words = name.split(' ');
    while (words.length > 1 && formal.test(words[0])) words.shift();
    while (words.length > 1 && formal.test(words[words.length - 1]))
        words.pop();
    return words.join(' ');
}

/** App locale → dictionary language. */
function language(locale: string) {
    const code = locale.toLowerCase();
    if (code === 'by') return 'be';
    if (code.startsWith('zh')) return 'zh';
    if (code === 'ary') return 'ar';
    return code.split('-')[0];
}

function byLanguage(names: Record<string, string>) {
    const result: Record<string, string> = {};
    for (const [languages, name] of Object.entries(names))
        for (const code of languages.split(',')) result[code] = name;
    return result;
}

function shared(a: KnownTeam, b: KnownTeam) {
    return a.leagues.filter((league) => b.leagues.includes(league));
}

/** A team a spelling may mean. `weak`: only one word of its name matched. */
interface Candidate {
    team: KnownTeam;
    weak: boolean;
}

// A much better known club wins a name it shares with small namesakes.
function prominent(list: KnownTeam[]) {
    if (list.length === 1) return list[0];
    const [first, second] = [...list].sort((a, b) => b.weight - a.weight);
    return first.weight >= 20 && first.weight >= second.weight * 2
        ? first
        : undefined;
}

const teamsOf = (list: Candidate[]) => [
    ...new Set(list.map(({ team }) => team)),
];

/**
 * A shared league decides between namesakes, and lets one word stand for
 * a club ("Lakers"). Without one, each side must be named in full and be
 * the best known of everything the spelling could mean.
 */
function choose(left: Candidate[], right: Candidate[]): KnownPair | undefined {
    const pairs: KnownPair[] = [];
    for (const a of teamsOf(left))
        for (const b of teamsOf(right)) {
            if (a.id === b.id) continue;
            const leagues = shared(a, b);
            if (leagues.length)
                pairs.push({
                    teams: [a, b],
                    league: leagues.length === 1 ? leagues[0] : undefined,
                });
        }
    if (pairs.length === 1) return pairs[0];
    if (pairs.length > 1) {
        const a = prominent([...new Set(pairs.map((p) => p.teams[0]))]);
        const b = prominent([...new Set(pairs.map((p) => p.teams[1]))]);
        return pairs.find((p) => p.teams[0] === a && p.teams[1] === b);
    }
    const named = (list: Candidate[]) => {
        const best = prominent(teamsOf(list));
        return list.some((c) => c.team === best && !c.weak) ? best : undefined;
    };
    const a = named(left);
    const b = named(right);
    return a && b && a.id !== b.id ? { teams: [a, b] } : undefined;
}

/**
 * Index the snapshot by the engine's own folded spelling, so a guide title
 * and a dictionary name meet on the same key.
 */
export function createTeamIndex(
    data: TeamDictionaryData,
    fold: (name: string) => string[] | undefined
): TeamIndex {
    const byKey = new Map<string, Candidate[]>();
    const byId = new Map<string, KnownTeam>();
    const add = (key: string, team: KnownTeam, weak: boolean) => {
        const list = byKey.get(key);
        if (list) list.push({ team, weak });
        else byKey.set(key, [{ team, weak }]);
    };
    for (const [id, sport, leagues, names, aliases, weight] of data.teams) {
        const team = {
            id,
            sport,
            leagues,
            names: byLanguage(names),
            weight: weight ?? 0,
        };
        byId.set(id, team);
        const keys = new Set<string>();
        const words = new Set<string>();
        for (const name of Object.values(names)) {
            const parts = fold(name)?.filter((word) => !affix.test(word));
            if (parts && parts.length > 1)
                for (const word of [parts[0], parts[parts.length - 1]])
                    if (word.length >= 5) words.add(word);
        }
        for (const name of [...Object.values(names), ...aliases]) {
            const parts = fold(name);
            if (parts) for (const key of teamKeys(parts)) keys.add(key);
        }
        // Two letters name too many clubs to mean one.
        for (const key of keys) if (key.length >= 3) add(key, team, false);
        for (const word of words) if (!keys.has(word)) add(word, team, true);
    }
    const candidates = (words: string[], sport?: string) => {
        const found = new Map<KnownTeam, Candidate>();
        for (const key of teamKeys(words))
            for (const candidate of byKey.get(key) ?? []) {
                if (sport && candidate.team.sport !== sport) continue;
                const known = found.get(candidate.team);
                if (!known || (known.weak && !candidate.weak))
                    found.set(candidate.team, candidate);
            }
        return [...found.values()];
    };
    const name = (names: Record<string, string> | undefined, locale: string) =>
        names?.[language(locale)] ?? names?.['en'];
    const leagues = new Map(
        Object.entries(data.leagues).map(([id, names]) => [
            id,
            byLanguage(names),
        ])
    );
    return {
        built: data.built,
        size: byId.size,
        resolve(sides, sport) {
            if (sides.length !== 2) return undefined;
            const left = candidates(sides[0], sport);
            const right = left.length ? candidates(sides[1], sport) : [];
            return right.length ? choose(left, right) : undefined;
        },
        team: (id) => byId.get(id),
        teamName: (id, locale) => {
            const found = name(byId.get(id)?.names, locale);
            return found && displayName(found);
        },
        leagueName: (id, locale) => name(leagues.get(id), locale),
    };
}
