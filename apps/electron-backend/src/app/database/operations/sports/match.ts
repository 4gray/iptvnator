import type { SportsDetection, SportsHit } from './sports.types';
// Local experiment. Keep all provider text inside the process.
const sportTerms = [
    ['futsal', 'мини[- ]футбол|футзал|futsal'],
    ['americanFootball', 'nfl|american football|американский футбол'],
    ['tableTennis', 'настольный теннис|table tennis|tischtennis'],
    ['waterPolo', 'водное поло|water polo|wasserball'],
    ['hockey', 'хоккей|хоке[ий]|[нквм]хл|[nk]hl|ice hockey|hockey|eishockey'],
    [
        'basketball',
        'баскетбол|basketball|baloncesto|нба|wnba|nba|евролига|euroleague',
    ],
    ['volleyball', 'волейбол|volleyball|pallavolo'],
    ['handball', 'гандбол|handball|balonmano'],
    ['baseball', 'бейсбол|baseball|mlb'],
    ['rugby', 'регби|rugby'],
    ['tennis', 'теннис|tennis|atp|wta'],
    [
        'soccer',
        'футбол|football|soccer|fußball|fussball|futbol|calcio|uefa|уефа|[ар]пл|bundesliga|премьер[- ]лига|premier league|лига чемпионов|la ?liga|serie a|ligue 1|champions league|europa league|primera division',
    ],
].map(([sport, terms]): [string, RegExp] => [
    sport,
    new RegExp('(?<![а-яa-z])(?:' + terms + ')(?![а-яa-z])', 'u'),
]);

const fold = (s) =>
    s
        .normalize('NFKC')
        .toLowerCase()
        .replaceAll('ё', 'е')
        .replace(/[à-ž]/gu, (ch) => ch.normalize('NFD').replace(/\p{M}/gu, ''));
const identify = (s) => sportTerms.find(([, re]) => re.test(s))?.[0];
const nonMatch =
    /обзор|дайджест|студи[яию]|хайлайт|лучшие моменты|итоги|анонс|новости|топ[- ]?\d+|интервью|превью|сборная тура|highlights?|magazin|round[- ]?up|preview|review|documentary|post[- ]?game|pre[- ]?game|talkshow|конференция|konferenz|zusammenfassung|resumen|summary/u;
const repeat =
    /повтор|запись|в записи|replay|re-?live|wiederholung|rediffusion|aufzeichnung|архив/u;
const explicit = /(?<!\S)(?:vs?\.?|против|gegen|contre|@)(?!\S)/iu;
const dash = /\s+[-–—−‐]\s+|[–—−]/u;
export const liveHint =
    /(?:\b(?:live|direct|direkt)\b|прям(?:ая|ой|ом)\s+(?:эфир|трансляци))/iu;
const junk =
    /(?:\b(?:live|hd|uhd|fhd|4k|direct|direkt|tv|final|cup|league|division|round|season|spieltag|sport|group|day|match|women|men|derby|playoffs?|games?|racing)\b|лига|лиги|плей[- ]офф|группа|куб[ок]|чемпионат|трансляц|эфир|запис[ьи]|финал|матч|турнир|тур[а ]|сезон|женщины|мужчины|выпуск|спорт|обзор|этап|раунд|^\d+[:./-]\d+)/u;
const cyrillic = Object.fromEntries(
    [...'абвгдежзийклмнопрстуфхцчшщъыьэюя'].map((ch, i) => [
        ch,
        [
            'a',
            'b',
            'v',
            'g',
            'd',
            'e',
            'zh',
            'z',
            'i',
            'y',
            'k',
            'l',
            'm',
            'n',
            'o',
            'p',
            'r',
            's',
            't',
            'u',
            'f',
            'kh',
            'ts',
            'ch',
            'sh',
            'shch',
            '',
            'y',
            '',
            'e',
            'yu',
            'ya',
        ][i],
    ])
);
function participant(chunk) {
    const name = chunk
        .replace(/[^\p{L}\d\s'’-]/gu, ' ')
        .trim()
        .replace(
            /^(?:fc|фк|хк|бк|hc|live|повтор)\s+|\s+(?:fc|фк|live|повтор|hd|uhd)$/gu,
            ''
        )
        .replace(/\s+/g, ' ')
        .trim();
    if (
        name.length > 44 ||
        name.split(' ').length > 5 ||
        !/\p{L}{2}/u.test(name) ||
        junk.test(name) ||
        identify(name)
    )
        return null;
    const words = name
        .replace(/[а-я]/gu, (ch) => cyrillic[ch] ?? ch)
        .replace(/['’]/gu, '')
        .split(/[-\s]+/u)
        .filter(Boolean);
    return { words, cyrillic: /[а-я]/u.test(name) };
}

function splitSides(text) {
    const line = text
        .normalize('NFKC')
        .replace(/[«»"“”]/gu, '')
        .replace(/\([^()]*\)|\[[^\]]*\]/gu, ' ')
        .replace(
            /\b(?:replay|live|re-live)\b|прямая трансляция|прямой эфир|повтор|в записи/giu,
            ' '
        )
        .replace(/(?<!серия )(?<!\p{L})(\p{L})\.\s+(?=\p{L})/giu, '$1 ')
        .replace(/\s+/g, ' ')
        .trim();
    const strong = explicit.test(line);
    const halves = line.split(strong ? explicit : dash);
    if (halves.length !== 2) return;
    const split = /[|:;•·,!\n]|\.\s|(?:\s[-–—]\s)/u;
    return [
        halves[0].trim().split(split).at(-1),
        halves[1].trim().split(split)[0],
    ];
}

// Retain the provider's spelling for local review. Never use display labels as keys.
export function displaySides(text) {
    return splitSides(text)?.map((s) =>
        s.trim().replace(/^[^\p{L}\d]+|[. ]+$/gu, '')
    );
}

function opponents(text) {
    const sides = splitSides(text);
    if (!sides) return;
    const teams = sides.map(participant);
    if (!teams.every(Boolean)) return;
    const [a, b] = teams.map(({ words }) => words.join('')).sort();
    if (!a || !b || a === b) return;
    return { pair: a + '/' + b, teams };
}

function qualifiers(t) {
    const age = t.match(/(?:\bu|ю|до)[- ]?(\d{2})(?!\d)/u)?.[1];
    const female =
        /женщин|женск|дівчат|девуш|девоч|\(ж\)|\bwomen|\bladies\b|frauen|feminin|\(w\)|wnba/u.test(
            t
        );
    const junior =
        /молодеж|юниор|юнош|юнац|резерв|youth|junior|резервист|(?<!\p{L})мхл(?!\p{L})/u.test(
            t
        );
    const format = /парный разряд|doubles/u.test(t);
    const variant = /3[xх×]3|3 on 3/u.test(t);
    return [age ?? '', female, junior, format, variant].join(':');
}

function dateInTitle(text, start) {
    const date = text.match(/\b(\d{1,2})\.(\d{2})\.(\d{4}|\d{2})\b/u);
    if (!date) return;
    const year = Number(date[3]) + (date[3].length === 2 ? 2000 : 0);
    const instant = Date.UTC(year, Number(date[2]) - 1, Number(date[1]));
    const d = new Date(instant);
    if (
        d.getUTCMonth() + 1 !== Number(date[2]) ||
        d.getUTCDate() !== Number(date[1])
    )
        return;
    // A past date is evidence of possible archive content, not proof of a replay.
    if (start - instant >= 36 * 3600000) return instant;
}

export function channelSignal(name) {
    return identify(fold(name));
}

export function detect({
    title,
    category = '',
    description = '',
    channelSport,
    start,
    stop,
    allowUnknown = false,
}: {
    title: string;
    category?: string;
    description?: string;
    channelSport?: string;
    start: number;
    stop: number;
    allowUnknown?: boolean;
}): SportsDetection {
    const minutes = (stop - start) / 60000;
    if (!(minutes >= 35 && minutes <= 360)) return { skip: 'duration' };
    const text = fold(title);
    const sport = identify(text) || identify(fold(category)) || channelSport;
    if (!sport && (!allowUnknown || !(dash.test(text) || explicit.test(text))))
        return { skip: 'unknownSport' };
    if (nonMatch.test(text)) return { skip: 'editorial', sport };
    const fromTitle = opponents(text);
    const lead = fromTitle || !sport ? '' : leadLine(description);
    const parsed = fromTitle || leadOpponents(lead);
    if (!parsed)
        return {
            skip: 'noPair',
            sport,
            live: liveHint.test(text) && !repeat.test(text),
        };
    return detected(parsed, sport, text + ' ' + lead, {
        past: dateInTitle(text, start),
        field: fromTitle ? 'title' : 'description',
    });
}

function detected(
    { pair, teams }: NonNullable<ReturnType<typeof opponents>>,
    sport: string | undefined,
    context: string,
    {
        past,
        field,
    }: { past: number | undefined; field: 'title' | 'description' }
): SportsDetection {
    const kind = airingKind(context, past);
    const identity = [
        pair,
        qualifiers(context),
        kind === 'repeat' ? 'replay' : 'airing',
        past ?? '',
    ].join('|');
    return {
        key: sport ? sport + '|' + identity : undefined,
        identity,
        pair,
        teams,
        sport,
        kind,
        field,
    };
}

// Only use a short, self-contained matchup in the first line of a description.
const leadLine = (description: string) =>
    fold(description.slice(0, 160).split(/[\n!?]/, 1)[0]);

function leadOpponents(lead: string) {
    if (!lead || lead.length > 100 || nonMatch.test(lead)) return;
    return opponents(lead);
}

function airingKind(context: string, past: number | undefined) {
    if (repeat.test(context)) return 'repeat';
    if (past !== undefined) return 'olderDate';
    return liveHint.test(context) ? 'markedLive' : 'unspecified';
}

// An unclassified title can borrow a sport only from another channel.
// Never promote a borrowed label to an anchor for additional listings.
export function resolveUnknownSports(anchors, pending) {
    const index = new Map();
    for (const anchor of anchors) {
        if (!anchor.sport || anchor.borrowed || anchor.field !== 'title')
            continue;
        if (!index.has(anchor.identity)) index.set(anchor.identity, []);
        index.get(anchor.identity).push(anchor);
    }
    const resolved = [];
    for (const row of pending) {
        const candidates = index.get(row.identity);
        if (!candidates) continue;
        const nearby = candidates.filter(
            (a) =>
                a.ch.channel !== row.ch.channel &&
                Math.abs(a.start - row.start) <= 10 * 60000
        );
        const sports = new Set(nearby.map((a) => a.sport));
        if (sports.size !== 1) continue;
        const [sport] = sports;
        resolved.push({
            ...row,
            sport,
            key: sport + '|' + row.identity,
            borrowed: true,
            dependsOnInferred: nearby.every((a) => a.inferred),
        });
    }
    return resolved;
}

// Bound the entire cluster, not just neighbours. One long slot must not
// transitively join two short matches. Times are absolute instants in ms.
export function groupMatches(hits: SportsHit[], toleranceMinutes = 30) {
    const last = new Map<string, SportsHit[]>(),
        groups: SportsHit[][] = [];
    for (const item of [...hits].sort(
        (a, b) => a.start - b.start || a.stop - b.stop
    )) {
        const group = last.get(item.key);
        if (
            group &&
            item.start - group[0].start <= toleranceMinutes * 60000 &&
            group.every(
                (x) =>
                    Math.min(x.stop, item.stop) - item.start >=
                    Math.min(item.stop - item.start, x.stop - x.start) / 2
            )
        ) {
            group.push(item);
        } else {
            const next = [item];
            groups.push(next);
            last.set(item.key, next);
        }
    }
    return groups;
}
