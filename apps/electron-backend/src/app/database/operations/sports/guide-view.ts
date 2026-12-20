import {
    SPORTS_GUIDE_MAX_MATCHES,
    type ElectronBridgeSportsGuideRequest,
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

function match(card: any): SportsGuideMatch {
    const parts: any[] = card.parts ?? [card];
    const best = card.air.best;
    let bestIndex: [number, number] | undefined;
    parts.forEach((part, i) => {
        const j = part.rows.indexOf(best);
        if (best && j >= 0 && !bestIndex) bestIndex = [i, j];
    });
    const variants = [...new Set<string>(card.variants ?? [])].filter(
        (title) => title !== card.title
    );
    const dispute = card.dispute;
    return {
        id: card.id,
        title: card.title,
        sport: card.sport,
        watch: card.watch,
        state: card.air.state,
        startMs: cardStart(card),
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
    const ordered = results.sort(
        (a: any, b: any) => cardStart(a) - cardStart(b)
    );
    return {
        rows: data.rows,
        guideSources: data.sources ?? 0,
        guideChannels: data.channels ?? 0,
        selection,
        confirmedCount: confirmed.length,
        allCount: all.length,
        playlists,
        stalkerPlaylists: data.catalog?.stalker ?? 0,
        matches: ordered.slice(0, SPORTS_GUIDE_MAX_MATCHES).map(match),
        totals: totals as SportsGuideResponse['totals'],
        truncated: ordered.length > SPORTS_GUIDE_MAX_MATCHES,
    };
}
