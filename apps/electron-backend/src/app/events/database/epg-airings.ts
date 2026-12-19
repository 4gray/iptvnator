import {
    normalizeTitleKeys,
    type ElectronBridgeEpgAiring,
    type ElectronBridgeEpgAiringQuery,
    type ElectronBridgeEpgAiringsRequest,
    type ElectronBridgeEpgAiringStream,
} from '@iptvnator/shared/interfaces';

/** Raw programme columns of the airings scan, plus the channel's metadata. */
export interface EpgAiringRow {
    channel_id: string;
    start: string;
    stop: string;
    title: string;
    /** Start of the description, for one-word titles only. */
    description?: string | null;
    category?: string | null;
    channel_name: string | null;
    channel_icon: string | null;
}

/** An Xtream live stream carrying an XMLTV channel id. */
export interface EpgAiringStreamRow {
    epg_channel_id: string;
    xtream_id: number;
    title: string;
    logo: string | null;
    playlist_id: string;
}

export const EPG_AIRINGS_PER_QUERY = 5;
export const EPG_AIRINGS_MAX_QUERIES = 64;
const MAX_TITLES_PER_QUERY = 4;
const MAX_WINDOW_MS = 72 * 60 * 60 * 1000;
/**
 * Shorter keys ("it", "up") match far too many unrelated programmes for a
 * title-only join to be trusted.
 */
const MIN_KEY_LENGTH = 3;

/** The comparison key of a programme or graph title. */
export function airingTitleKey(title: string | null | undefined): string {
    return normalizeTitleKeys(title).base;
}

/** A sanitised request, or null when nothing can be asked. */
export function normalizeAiringsRequest(
    request: unknown
): ElectronBridgeEpgAiringsRequest | null {
    const value = request as Partial<ElectronBridgeEpgAiringsRequest> | null;
    const fromMs = Number(value?.fromMs);
    const toMs = Number(value?.toMs);
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs)
        return null;
    const queries: ElectronBridgeEpgAiringQuery[] = [];
    for (const query of Array.isArray(value?.queries) ? value.queries : []) {
        const key = typeof query?.key === 'string' ? query.key : '';
        const titles = (Array.isArray(query?.titles) ? query.titles : [])
            .filter((title): title is string => typeof title === 'string')
            .slice(0, MAX_TITLES_PER_QUERY);
        const year = Number(query?.year);
        if (key && titles.length)
            queries.push({
                key,
                titles,
                ...(Number.isInteger(year) && year > 1800 ? { year } : {}),
            });
        if (queries.length === EPG_AIRINGS_MAX_QUERIES) break;
    }
    if (!queries.length) return null;
    return {
        queries,
        fromMs,
        toMs: Math.min(toMs, fromMs + MAX_WINDOW_MS),
    };
}

/** Programmes grouped by title key, each list in start order. */
export function indexAiringRows(
    rows: readonly EpgAiringRow[]
): Map<string, EpgAiringRow[]> {
    const index = new Map<string, EpgAiringRow[]>();
    for (const row of rows) {
        const key = airingTitleKey(row.title);
        if (key.length < MIN_KEY_LENGTH) continue;
        const list = index.get(key);
        if (list) list.push(row);
        else index.set(key, [row]);
    }
    for (const list of index.values()) {
        list.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    }
    return index;
}

/**
 * A one-word title ("Action", "Speed") names too many unrelated
 * programmes; it counts only when the listing mentions the title's year.
 */
function confirmsAiring(
    key: string,
    row: EpgAiringRow,
    year: number | undefined
): boolean {
    if (key.includes(' ')) return true;
    if (!year) return false;
    return `${row.title} ${row.category ?? ''} ${row.description ?? ''}`.includes(
        String(year)
    );
}

/**
 * Up to `EPG_AIRINGS_PER_QUERY` programmes per query overlapping the
 * window, soonest first, one per channel and start.
 */
export function matchAiringRows(
    index: ReadonlyMap<string, EpgAiringRow[]>,
    request: ElectronBridgeEpgAiringsRequest
): Record<string, EpgAiringRow[]> {
    const answer: Record<string, EpgAiringRow[]> = {};
    for (const query of request.queries) {
        const keys = new Set(
            query.titles
                .map(airingTitleKey)
                .filter((key) => key.length >= MIN_KEY_LENGTH)
        );
        const seen = new Set<string>();
        const rows: EpgAiringRow[] = [];
        for (const key of keys) {
            for (const row of index.get(key) ?? []) {
                const start = Date.parse(row.start);
                const stop = Date.parse(row.stop);
                if (!(stop > request.fromMs && start < request.toMs)) continue;
                if (!confirmsAiring(key, row, query.year)) continue;
                const id = `${row.channel_id}|${start}`;
                if (seen.has(id)) continue;
                seen.add(id);
                rows.push(row);
            }
        }
        rows.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
        if (rows.length)
            answer[query.key] = rows.slice(0, EPG_AIRINGS_PER_QUERY);
    }
    return answer;
}

/** Streams by lower-cased XMLTV id; the first row per id wins. */
export function indexAiringStreams(
    rows: readonly EpgAiringStreamRow[]
): Map<string, ElectronBridgeEpgAiringStream> {
    const streams = new Map<string, ElectronBridgeEpgAiringStream>();
    for (const row of rows) {
        const key = String(row.epg_channel_id ?? '').toLowerCase();
        if (!key || streams.has(key)) continue;
        streams.set(key, {
            playlistId: row.playlist_id,
            xtreamId: Number(row.xtream_id),
            title: row.title,
            logo: row.logo || null,
        });
    }
    return streams;
}

/** The bridge answer: matched programmes with their playable streams. */
export function toAirings(
    matched: Record<string, EpgAiringRow[]>,
    streams: ReadonlyMap<string, ElectronBridgeEpgAiringStream>
): Record<string, ElectronBridgeEpgAiring[]> {
    const answer: Record<string, ElectronBridgeEpgAiring[]> = {};
    for (const [key, rows] of Object.entries(matched)) {
        answer[key] = rows.map((row) => ({
            title: row.title,
            start: row.start,
            stop: row.stop,
            channelId: row.channel_id,
            channelName: row.channel_name ?? null,
            channelIcon: row.channel_icon ?? null,
            stream: streams.get(row.channel_id.toLowerCase()) ?? null,
        }));
    }
    return answer;
}
