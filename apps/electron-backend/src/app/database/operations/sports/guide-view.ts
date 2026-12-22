import {
    SPORTS_GUIDE_MAX_MATCHES,
    type ElectronBridgeSportsGuideRequest,
    type SportsBroadcastState,
    type SportsGuideEvidence,
    type SportsGuideMatch,
    type SportsGuidePlaylist,
    type SportsGuideResponse,
    type SportsGuideShow,
    type SportsGuideShowing,
    type SportsSelection,
} from '@iptvnator/shared/interfaces';
import { cardStart, matchCards, reviewSchedule, watchCards } from './cards';
import { broadcastFor, coverage } from './coverage';
import { STUDIO_LEAD, teamIndex } from './match';
import type { SportsVerdict } from './sports.types';

/* eslint-disable @typescript-eslint/no-explicit-any -- engine cards are open records; this file is where they become typed DTOs */

const EVIDENCE_NUMBERS = [
    'count',
    'minutes',
    'short',
    'long',
    'repeats',
    'lead',
] as const;

function evidence(verdict?: SportsVerdict): SportsGuideEvidence | undefined {
    if (!verdict) return undefined;
    const result: SportsGuideEvidence = {
        state: verdict.state,
        reason: verdict.reason,
    };
    if (Number.isFinite(verdict.at)) result.atMs = verdict.at;
    if (verdict.channel) result.channel = verdict.channel;
    for (const key of EVIDENCE_NUMBERS) {
        if (Number.isFinite(verdict[key])) result[key] = verdict[key];
    }
    return result;
}

function show(row: any): SportsGuideShow {
    return {
        channel: row.channel,
        source: row.source,
        startMs: row.start,
        stopMs: row.stop,
        title: row.title,
        evidence: evidence(row.broadcast),
        ...(row.detail ? { description: row.detail } : {}),
        ...(row.field === 'description' ? { pairFromDescription: true } : {}),
        ...(row.inferred ? { inferredStop: true } : {}),
        options: (row.matches ?? []).map((m: any) => ({
            playlistId: m.playlist,
            name: m.name,
            via: m.via,
            ...(m.item ? { itemId: m.item } : {}),
        })),
    };
}

function showing(part: any): SportsGuideShowing {
    return {
        startMs: Math.min(...part.rows.map((r: any) => r.start)),
        stopMs: Math.max(...part.rows.map((r: any) => r.stop)),
        state: part.air?.state ?? 'unknown',
        ...(part.reason ? { joinReason: part.reason } : {}),
        ...(part.ended ? { ended: true } : {}),
        shows: part.rows.map(show),
    };
}

/** The verdict worth explaining first, as the prototype's detail view chose it. */
function leadEvidence(card: any): SportsVerdict | undefined {
    if (card.translation) return undefined;
    if (card.signal) return card.signal;
    const rows: any[] = card.air.rows;
    if (card.profiled) return card.air.best?.broadcast;
    if (card.historical)
        return rows.find((r) => r.broadcast?.history)?.broadcast;
    if (card.refined) return rows.find((r) => r.broadcast?.refined)?.broadcast;
    return undefined;
}

/**
 * The start most listings agree on. A channel that opens with its studio
 * lists the game earlier; on a tie the later start is the kick-off.
 */
function kickoff(card: any): number {
    const base = cardStart(card);
    if (card.dispute) return base;
    const parts: any[] = card.parts ?? [card];
    const best = card.watch && card.air.best;
    const rows: any[] = (
        parts.find((part) => part.rows.includes(best)) ??
        card.focus ??
        card
    ).rows;
    const first = Math.min(...rows.map((r) => r.start));
    const votes = new Map<number, number>();
    for (const { start } of rows)
        if (start - first <= STUDIO_LEAD)
            votes.set(start, (votes.get(start) ?? 0) + 1);
    // A few minutes apart is how schedules round, not a studio.
    if (votes.size < 2 || Math.max(...votes.keys()) - first < 10 * 60000)
        return base;
    return [...votes].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
}

const CYRILLIC = /[а-яёіїєў]/iu;

/**
 * The guide's own spelling in the script of the app language, when one of
 * the joined listings has it: that is how the viewer knows the game.
 */
function ownSpelling(card: any, locale: string): string | undefined {
    const cyrillic = /^(?:ru|uk|by|be)\b/i.test(locale);
    const spellings: string[] = [card, ...(card.parts ?? [])].flatMap(
        (part) => part.spellings ?? []
    );
    return spellings.find((title) => CYRILLIC.test(title) === cyrillic);
}

/** Sides, league and title in the app language, where the dictionary knows them. */
function naming(card: any, locale: string) {
    const index = teamIndex();
    const sides: { key: string; name?: string }[] | undefined = card.sides;
    if (!sides?.length) return { title: card.title };
    const named = sides.map(({ key, name }) => ({
        key,
        name: (index?.teamName(key, locale) ?? name ?? '') as string,
    }));
    const known = named.every(({ key }) => !key.startsWith('n:'));
    const league = card.league && index?.leagueName(card.league, locale);
    return {
        title: known
            ? (ownSpelling(card, locale) ??
              named.map(({ name }) => name).join(' — '))
            : card.title,
        ...(named.every(({ name }) => name) ? { sides: named } : {}),
        ...(league ? { league: { key: card.league, name: league } } : {}),
        ...(known ? { known: true } : {}),
    };
}

function match(card: any, locale: string): SportsGuideMatch {
    // A match no channel of the user carries has nothing to vote with: its
    // one showing keeps the guide's own word, as the parts of a folded
    // match do, while the match itself stays unmatched.
    const parts: any[] = card.parts ?? [
        card.air.rows.length
            ? card
            : { ...card, air: broadcastFor(card, '', 'all') },
    ];
    const best = card.air.best;
    let bestIndex: [number, number] | undefined;
    parts.forEach((part, i) => {
        const j = part.rows.indexOf(best);
        if (best && j >= 0 && !bestIndex) bestIndex = [i, j];
    });
    const names = naming(card, locale);
    const variants = [
        ...new Set<string>([
            ...(card.variants ?? []),
            ...parts.flatMap((part) => part.spellings ?? []),
        ]),
    ].filter((title) => title !== names.title);
    const dispute = card.dispute;
    return {
        id: card.id,
        ...names,
        sport: card.sport,
        watch: card.watch,
        state: card.air.state,
        startMs: kickoff(card),
        ...(bestIndex ? { best: bestIndex } : {}),
        evidence: evidence(leadEvidence(card)),
        showings: parts.map(showing),
        ...(variants.length ? { variants } : {}),
        ...(card.translation ? { translated: true } : {}),
        ...(dispute
            ? {
                  dispute: {
                      atMs: dispute.at,
                      startMs: dispute.event.rows[0].start,
                      stopMs: dispute.event.rows[0].stop,
                      channels: dispute.event.rows.map((r: any) => r.channel),
                      aligned: dispute.aligned,
                      compared: dispute.compared,
                  },
              }
            : {}),
        channels: card.count,
        sources: card.sources,
    };
}

const foldText = (text: string) => text.toLowerCase().replace(/ё/g, 'е');

function isLiveMatchState(state: SportsBroadcastState): boolean {
    return state === 'live' || state === 'likelyLive';
}

function focusShowing(
    item: SportsGuideMatch,
    playlistId: string,
    nowMs: number
): SportsGuideShowing {
    const isExact = (via: string) => via === 'id' || via === 'manual';
    const hasExact = (show: SportsGuideShowing['shows'][number]) =>
        show.options.some(
            (opt) =>
                (!playlistId || opt.playlistId === playlistId) &&
                isExact(opt.via)
        );
    const own = item.showings.filter((s) => s.shows.some(hasExact));
    const pool = own.length ? own : item.showings;
    const shows = (s: SportsGuideShowing) =>
        own.length ? s.shows.filter(hasExact) : s.shows;
    const onNow = pool.find((s) =>
        shows(s).some((show) => show.startMs <= nowMs && nowMs < show.stopMs)
    );
    if (onNow) return onNow;
    const next = pool
        .filter((s) => shows(s).some((show) => show.startMs > nowMs))
        .sort((a, b) => a.startMs - b.startMs)[0];
    return next ?? pool[pool.length - 1] ?? item.showings[0];
}

function pinKeyFor(item: SportsGuideMatch, displayOffsetMs = 0): string {
    if (!item.sides?.length) return item.id;
    const sides = item.sides.map((side) => side.key).sort();
    const day = new Date(item.startMs + displayOffsetMs)
        .toISOString()
        .slice(0, 10);
    return `${sides.join('/')}@${day}`;
}

function matchesSearch(item: SportsGuideMatch, words: string[]): boolean {
    if (!words.length) return true;
    const text = foldText(
        [
            item.title,
            item.league?.name ?? '',
            ...(item.variants ?? []),
            ...item.showings.flatMap((s) =>
                s.shows.map((show) =>
                    [
                        show.channel,
                        show.title,
                        ...show.options.map((opt) => opt.name),
                    ].join(' ')
                )
            ),
        ].join(' ')
    );
    return words.every((word) => text.includes(word));
}

function computeFacets(
    scoped: readonly SportsGuideMatch[],
    ofSport: readonly SportsGuideMatch[]
): NonNullable<SportsGuideResponse['facets']> {
    const sportMap = new Map<string, number>();
    for (const item of scoped)
        sportMap.set(item.sport, (sportMap.get(item.sport) ?? 0) + 1);
    const sports = [...sportMap]
        .map(([sport, count]) => ({ sport, count }))
        .sort((a, b) => b.count - a.count || a.sport.localeCompare(b.sport));

    const leagueMap = new Map<string, { name: string; count: number }>();
    for (const { league } of ofSport) {
        if (!league) continue;
        const entry = leagueMap.get(league.key) ?? {
            name: league.name,
            count: 0,
        };
        entry.count++;
        leagueMap.set(league.key, entry);
    }
    const leagues = [...leagueMap]
        .map(([key, entry]) => ({ key, ...entry }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

    return { scopedCount: scoped.length, sports, leagues };
}

/**
 * Playlist and clock dependent part of the pipeline: pick the windows, fold
 * them into matches and vote once per match from the chosen playlist's
 * exact channels. Cheap enough to repeat per request on cached scan data.
 */
export function buildSportsGuide(
    data: any,
    request: ElectronBridgeSportsGuideRequest
): SportsGuideResponse {
    const playlist = request.playlistId ?? '';
    const guide = reviewSchedule(data, true, true, true, true, true, true);
    const cardsFor = (selection: SportsSelection) =>
        matchCards(
            guide.events
                .filter(
                    (e: any) =>
                        !e.missed &&
                        (selection === 'all' || (e.diverse && !e.archive))
                )
                .map((e: any) => ({
                    ...e,
                    air: broadcastFor(e, playlist, 'all'),
                })),
            guide
        );
    const confirmed = cardsFor('confirmed');
    const all = cardsFor('all');
    // One schedule cannot confirm itself: widen instead of showing nothing.
    const selection: SportsSelection =
        request.selection === 'all' || !confirmed.length ? 'all' : 'confirmed';
    const cards = selection === 'all' ? all : confirmed;
    const { results, totals } = watchCards(
        cards,
        playlist,
        request.remainingOnly ? 'remaining' : 'exact',
        request.nowMs
    );
    const { byPlaylist } = coverage(cards, playlist, request.nowMs);
    const playlists: SportsGuidePlaylist[] = (data.catalog?.lists ?? []).map(
        (list: any) => ({
            id: list.key,
            type: list.type === 'Xtream' ? 'xtream' : 'm3u',
            channels: list.entries,
            exact: byPlaylist.get(list.key)?.exact ?? 0,
            suggested: byPlaylist.get(list.key)?.suggested ?? 0,
        })
    );
    const ordered = results.sort((a: any, b: any) => kickoff(a) - kickoff(b));
    const locale = request.locale ?? 'en';
    const allMatches = ordered.map((card: any) => match(card, locale));

    // Apply filters before the 400-match cap so later games remain reachable.
    const words = foldText((request.query ?? '').trim())
        .split(/\s+/)
        .filter(Boolean);
    const follows = request.follows ?? { teams: [], leagues: [], pins: [] };
    const displayOffsetMs = request.displayOffsetMs ?? 0;
    const scoped = allMatches.filter((item) => {
        if (
            request.liveOnly &&
            !isLiveMatchState(focusShowing(item, playlist, request.nowMs).state)
        )
            return false;
        if (request.mineOnly) {
            const mine =
                follows.pins.includes(pinKeyFor(item, displayOffsetMs)) ||
                (!!item.league && follows.leagues.includes(item.league.key)) ||
                (item.sides ?? []).some((s) => follows.teams.includes(s.key));
            if (!mine) return false;
        }
        return matchesSearch(item, words);
    });
    const ofSport = request.sport
        ? scoped.filter((item) => item.sport === request.sport)
        : scoped;
    const visible = request.league
        ? ofSport.filter((item) => item.league?.key === request.league)
        : ofSport;
    const facets = computeFacets(scoped, ofSport);

    const index = teamIndex();
    return {
        rows: data.rows,
        guideSources: data.sources ?? 0,
        guideChannels: data.channels ?? 0,
        selection,
        confirmedCount: confirmed.length,
        allCount: all.length,
        playlists,
        stalkerPlaylists: data.catalog?.stalker ?? 0,
        matches: visible.slice(0, SPORTS_GUIDE_MAX_MATCHES),
        totals: totals as SportsGuideResponse['totals'],
        truncated: visible.length > SPORTS_GUIDE_MAX_MATCHES,
        facets,
        ...(index
            ? { dictionary: { built: index.built, teams: index.size } }
            : {}),
    };
}
