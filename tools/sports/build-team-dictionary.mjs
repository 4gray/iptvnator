#!/usr/bin/env node
/**
 * Builds the Sports lab team dictionary from Wikidata (CC0).
 *
 *   node tools/sports/build-team-dictionary.mjs
 *
 * Reads team and league names in the app's languages from the public query
 * service and writes one generated module that ships with the Electron
 * backend. The snapshot is a JSON string, so the compiler never has to type
 * a literal with thousands of entries. The app itself never talks to Wikidata. Run it by hand when the
 * dictionary should be refreshed, review the diff and commit the result.
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const output = join(
    root,
    'apps/electron-backend/src/app/database/operations/sports/team-dictionary.data.ts'
);
const cacheDir = process.env.SPORTS_DICTIONARY_CACHE;
const endpoint = 'https://query.wikidata.org/sparql';

/** Wikidata language code → app locale file name where they differ. */
export const LANGUAGES = [
    'en',
    'ru',
    'uk',
    'be',
    'de',
    'es',
    'fr',
    'it',
    'pt',
    'nl',
    'pl',
    'tr',
    'el',
    'hu',
    'ar',
    'ja',
    'ko',
    'zh',
];
/** Scripts the transcription rules cannot bridge on their own. */
const BRIDGED = ['ru', 'uk', 'be', 'el', 'ar', 'ja', 'ko', 'zh'];

/** Engine sport → how its teams are found. */
const SPORTS = {
    soccer: ['?t wdt:P31 wd:Q476028 .', '?t wdt:P31 wd:Q6979593 .'],
    hockey: ['?t wdt:P641 wd:Q41466 .'],
    basketball: ['?t wdt:P641 wd:Q5372 .'],
    volleyball: ['?t wdt:P641 wd:Q1734 .'],
    handball: ['?t wdt:P641 wd:Q8418 .'],
    baseball: ['?t wdt:P641 wd:Q5369 .'],
    rugby: ['?t wdt:P641 wd:Q5849 .', '?t wdt:P641 wd:Q10962 .'],
    americanFootball: ['?t wdt:P641 wd:Q41323 .'],
    futsal: ['?t wdt:P641 wd:Q171401 .'],
    waterPolo: ['?t wdt:P641 wd:Q7707 .'],
};
/** National sides carry no league; every other team needs one. */
const scope = (pattern) =>
    pattern.includes('Q6979593')
        ? pattern
        : pattern.includes('P641')
          ? `${pattern} ?t wdt:P118 [] . ?t wdt:P31/wdt:P279* wd:Q12973014 .`
          : `${pattern} ?t wdt:P118 [] .`;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function query(name, sparql) {
    const cached = cacheDir && join(cacheDir, name + '.json');
    if (cached && existsSync(cached))
        return JSON.parse(readFileSync(cached, 'utf8'));
    for (let attempt = 1; ; attempt++) {
        const response = await fetch(
            endpoint + '?query=' + encodeURIComponent(sparql),
            {
                headers: {
                    Accept: 'application/sparql-results+json',
                    'User-Agent': 'sports-team-dictionary-build/1.0',
                },
            }
        );
        if (response.ok) {
            const rows = (await response.json()).results.bindings.map((row) =>
                Object.fromEntries(
                    Object.entries(row).map(([key, cell]) => [key, cell.value])
                )
            );
            if (cached) {
                mkdirSync(cacheDir, { recursive: true });
                writeFileSync(cached, JSON.stringify(rows));
            }
            await sleep(1500);
            return rows;
        }
        if (attempt >= 4)
            throw new Error(`${name}: HTTP ${response.status} from Wikidata`);
        await sleep(attempt * 20000);
    }
}

const id = (uri) => uri.slice(uri.lastIndexOf('/') + 1);
const clean = (text) => text.normalize('NFC').replace(/\s+/g, ' ').trim();

async function collect() {
    const teams = new Map();
    for (const [sport, patterns] of Object.entries(SPORTS)) {
        for (const [index, pattern] of patterns.entries()) {
            const where = scope(pattern);
            const key = `${sport}-${index}`;
            const members = await query(
                `${key}-teams`,
                `SELECT ?t (SAMPLE(?links) AS ?weight) (GROUP_CONCAT(DISTINCT ?l;separator=" ") AS ?leagues) WHERE { ${where} ?t wikibase:sitelinks ?links . OPTIONAL { ?t wdt:P118 ?l } } GROUP BY ?t`
            );
            for (const row of members) {
                const team = teams.get(id(row.t)) ?? {
                    sport,
                    // Wikipedia editions with an article: how well known it is.
                    weight: Number(row.weight) || 0,
                    leagues: new Set(),
                    names: {},
                    aliases: new Set(),
                };
                for (const league of (row.leagues ?? '').split(' '))
                    if (league) team.leagues.add(id(league));
                teams.set(id(row.t), team);
            }
            for (const language of LANGUAGES) {
                const labels = await query(
                    `${key}-${language}`,
                    `SELECT ?t ?label (GROUP_CONCAT(DISTINCT ?alt;separator="|") AS ?alts) WHERE { ${where} ?t rdfs:label ?label FILTER(lang(?label)="${language}") OPTIONAL { ?t skos:altLabel ?alt FILTER(lang(?alt)="${language}") } } GROUP BY ?t ?label`
                );
                for (const row of labels) {
                    const team = teams.get(id(row.t));
                    if (!team) continue;
                    team.names[language] = clean(row.label);
                    for (const alias of (row.alts ?? '').split('|'))
                        if (alias) team.aliases.add(clean(alias));
                }
                console.log(`${key} ${language}: ${labels.length}`);
            }
        }
    }
    return teams;
}

async function leagueNames(ids) {
    const leagues = {};
    for (let from = 0; from < ids.length; from += 200) {
        const values = ids
            .slice(from, from + 200)
            .map((league) => 'wd:' + league)
            .join(' ');
        const langs = await query(
            `leagues-${ids[from]}-${Math.min(from + 200, ids.length)}-${ids.length}`,
            `SELECT ?l (lang(?label) AS ?lang) ?label WHERE { VALUES ?l { ${values} } ?l rdfs:label ?label FILTER(lang(?label) IN (${LANGUAGES.map((l) => `"${l}"`).join(',')})) }`
        );
        for (const row of langs)
            (leagues[id(row.l)] ??= {})[row.lang] = clean(row.label);
    }
    // English is the fallback of every language: a league without an
    // English name borrows the first one it has.
    for (const names of Object.values(leagues)) {
        names.en ??= LANGUAGES.map((l) => names[l]).find(Boolean);
    }
    return leagues;
}

/**
 * Names keyed by the languages that use them (`"ru,uk": "Арсенал"`). A
 * language that spells the name like English is left out: English is the
 * fallback for every language.
 */
function compactNames(names) {
    const byName = new Map();
    for (const language of LANGUAGES) {
        const name = names[language];
        if (!name || (language !== 'en' && name === names.en)) continue;
        byName.set(name, [...(byName.get(name) ?? []), language]);
    }
    return Object.fromEntries(
        [...byName].map(([name, languages]) => [languages.join(','), name])
    );
}

/** Wikipedia editions with an article; lesser known teams are left out. */
const MIN_WEIGHT = 6;
/** Disambiguation labels ("Club (city)") are not how a guide writes. */
const usable = (alias) => alias.length <= 32 && !/[()[\],:]/.test(alias);

const teams = await collect();
const kept = [...teams].filter(
    ([, team]) =>
        team.names.en &&
        team.weight >= MIN_WEIGHT &&
        BRIDGED.some((l) => team.names[l])
);
const usedLeagues = new Map();
for (const [, team] of kept)
    for (const league of team.leagues)
        usedLeagues.set(league, (usedLeagues.get(league) ?? 0) + 1);
const leagues = await leagueNames([...usedLeagues.keys()].sort());
const dictionary = {
    source: 'Wikidata, CC0 1.0',
    built: new Date().toISOString().slice(0, 10),
    leagues: Object.fromEntries(
        Object.entries(leagues)
            .filter(([, names]) => names.en)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([league, names]) => [league, compactNames(names)])
    ),
    teams: kept
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([team, { sport, weight, leagues: own, names, aliases }]) => {
            const shown = new Set(Object.values(names));
            const extra = [...aliases]
                .filter((alias) => !shown.has(alias) && usable(alias))
                .sort();
            return [
                team,
                sport,
                [...own].filter((league) => leagues[league]?.en).sort(),
                compactNames(names),
                extra,
                weight,
            ];
        }),
};
mkdirSync(dirname(output), { recursive: true });
writeFileSync(
    output,
    [
        '// Generated by tools/sports/build-team-dictionary.mjs. Do not edit.',
        '// Team and league names: Wikidata, CC0 1.0.',
        '/* eslint-disable */',
        'export const TEAM_DICTIONARY_JSON =',
        "    '" +
            JSON.stringify(dictionary)
                .replace(/\\/g, '\\\\')
                .replace(/'/g, "\\'") +
            "';",
        '',
    ].join('\n')
);
console.log(
    `${dictionary.teams.length} teams of ${teams.size}, ${Object.keys(dictionary.leagues).length} leagues → ${output}`
);
