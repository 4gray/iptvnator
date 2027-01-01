/**
 * Intro and recap times of a series episode from TheIntroDB, a community
 * database, for the player's "Skip intro" button when the file carries no
 * chapters. The lookup names the series, season and episode being watched,
 * so the callers run it only after the viewer agreed
 * (`Settings.playerSkipIntroOnline`). Its terms allow requests from the
 * viewer's own device and a cache for the session only: nothing here is
 * stored or proxied.
 */
import type { ChapterSkipSegment } from './skip-segment-chapters.util';

/** Whether intro times may be looked up online; `ask` until the viewer answers. */
export type OnlineSkipLookupConsent = 'ask' | 'on' | 'off';

export function onlineSkipLookupConsent(
    value: unknown
): OnlineSkipLookupConsent {
    return value === 'on' || value === 'off' ? value : 'ask';
}

/** What names an episode to the service. */
export interface OnlineSkipEpisode {
    tmdbId: number;
    seasonNumber: number;
    episodeNumber: number;
}

const ONLINE_SKIP_API_URL = 'https://api.theintrodb.org/v4/media';
/** Shorter than this, a jump saves nothing. */
const ONLINE_SEGMENT_MIN_SECONDS = 5;
/** Longer than this, the entry is not an intro or a recap. */
const ONLINE_SEGMENT_MAX_SECONDS = 5 * 60;
/**
 * The times belong to one cut of the episode. When the service reports that
 * cut's length and the playing file differs by more than this, another cut
 * is playing and the times would land in the wrong place.
 */
const ONLINE_DURATION_TOLERANCE_SECONDS = 5;

function positiveInteger(value: unknown): number | null {
    const parsed = typeof value === 'string' ? Number(value) : value;
    return typeof parsed === 'number' && Number.isInteger(parsed) && parsed > 0
        ? parsed
        : null;
}

/**
 * The episode as the service addresses it, or null when a part is missing:
 * no TMDB match, a season the portal could not number.
 */
export function onlineSkipEpisode(
    tmdbId: unknown,
    seasonNumber: unknown,
    episodeNumber: unknown
): OnlineSkipEpisode | null {
    const id = positiveInteger(tmdbId);
    const season = positiveInteger(seasonNumber);
    const episode = positiveInteger(episodeNumber);
    return id && season && episode
        ? { tmdbId: id, seasonNumber: season, episodeNumber: episode }
        : null;
}

/** One cache entry per episode and file length (to the second). */
export function onlineSkipCacheKey(
    episode: OnlineSkipEpisode,
    durationSeconds: number
): string {
    return [
        episode.tmdbId,
        episode.seasonNumber,
        episode.episodeNumber,
        Math.round(durationSeconds),
    ].join(':');
}

/**
 * The lookup address. The file's length lets the service pick the matching
 * cut; `details` makes it report that cut's length for the check below.
 */
export function onlineSkipLookupUrl(
    episode: OnlineSkipEpisode,
    durationSeconds: number
): string {
    const query = new URLSearchParams({
        tmdb_id: String(episode.tmdbId),
        season: String(episode.seasonNumber),
        episode: String(episode.episodeNumber),
        duration_ms: String(Math.round(durationSeconds * 1000)),
        details: 'true',
    });
    return `${ONLINE_SKIP_API_URL}?${query.toString()}`;
}

function entries(value: unknown): readonly Record<string, unknown>[] {
    return Array.isArray(value)
        ? value.filter(
              (entry): entry is Record<string, unknown> =>
                  !!entry && typeof entry === 'object'
          )
        : [];
}

function segmentsOfKind(
    kind: ChapterSkipSegment['kind'],
    value: unknown,
    durationSeconds: number
): ChapterSkipSegment[] {
    const segments: ChapterSkipSegment[] = [];
    for (const entry of entries(value)) {
        // A missing start means "from the beginning"; a missing end means
        // "to the end of the file", which no intro or recap is.
        const startMs = entry['start_ms'] ?? 0;
        const endMs = entry['end_ms'];
        if (typeof startMs !== 'number' || typeof endMs !== 'number') {
            continue;
        }
        const startSeconds = Math.max(0, startMs / 1000);
        const endSeconds = endMs / 1000;
        const length = endSeconds - startSeconds;
        if (
            Number.isFinite(length) &&
            length >= ONLINE_SEGMENT_MIN_SECONDS &&
            length <= ONLINE_SEGMENT_MAX_SECONDS &&
            endSeconds <= durationSeconds
        ) {
            segments.push({ kind, startSeconds, endSeconds });
        }
    }
    return segments;
}

/**
 * The intros and recaps in the service's answer, in playback order. Empty
 * when the answer is not an episode record, names another cut of the
 * episode, or holds nothing usable. An episode can have several of a kind.
 */
export function onlineSkipSegments(
    payload: unknown,
    durationSeconds: number
): ChapterSkipSegment[] {
    if (
        !payload ||
        typeof payload !== 'object' ||
        !Number.isFinite(durationSeconds) ||
        durationSeconds <= 0
    ) {
        return [];
    }
    const record = payload as Record<string, unknown>;
    const cutMs = record['group_duration_ms'];
    if (
        typeof cutMs === 'number' &&
        Math.abs(cutMs / 1000 - durationSeconds) >
            ONLINE_DURATION_TOLERANCE_SECONDS
    ) {
        return [];
    }
    return [
        ...segmentsOfKind('recap', record['recap'], durationSeconds),
        ...segmentsOfKind('intro', record['intro'], durationSeconds),
    ].sort((a, b) => a.startSeconds - b.startSeconds);
}
