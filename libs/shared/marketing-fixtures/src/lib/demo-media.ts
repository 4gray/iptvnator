import { EDGE_CHANNELS, EDGE_MOVIE } from './edge-fixtures';
import { MARKETING_LIVE_CHANNELS } from './marketing-live-fixtures';
import { MARKETING_LIVE_STREAM_ID_BASE } from './marketing-m3u';

export const DEMO_MEDIA_ROOT = 'libs/shared/marketing-fixtures/media';
const hlsType = 'application/vnd.apple.mpegurl';
const clipSeconds = 12;
const cardCount = 8;

// IDs have the same provider-neutral order across all three playlists.
const cards = MARKETING_LIVE_CHANNELS.map((_, index) => index % cardCount);

function masterPlaylist() {
    return [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        '#EXT-X-STREAM-INF:BANDWIDTH=105000,RESOLUTION=160x90',
        '53010.m3u8?quality=low',
        '#EXT-X-STREAM-INF:BANDWIDTH=150000,RESOLUTION=320x180',
        '53010.m3u8?quality=high',
        '',
    ].join('\n');
}

// A sliding window works without keeping a timer or per-viewer state.
// Every repeated TS clip starts its timestamps over at a discontinuity.
function livePlaylist(id: number, low: boolean, nowMs: number) {
    const start = Math.floor(nowMs / (clipSeconds * 1000));
    const lines = [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        `#EXT-X-TARGETDURATION:${clipSeconds}`,
        `#EXT-X-MEDIA-SEQUENCE:${start}`,
        `#EXT-X-DISCONTINUITY-SEQUENCE:${start}`,
    ];
    for (let n = 0; n < 4; n++) {
        if (n) lines.push('#EXT-X-DISCONTINUITY');
        lines.push(
            `#EXTINF:${clipSeconds},`,
            `${id}.ts?segment=${start + n}${low ? '&quality=low' : ''}`
        );
    }
    return lines.join('\n') + '\n';
}

export type DemoMediaProfile = 'marketing' | 'edge';
type MediaResponse =
    | { status: 403 | 404 }
    | { type: string; file: string }
    | { type: string; body: string }
    | { type: string; stallMs: number };

export const DEMO_MOVIE_ROUTE = `/demo/movie/${EDGE_MOVIE.id}.mp4`;

// Only these names can reach sendFile. Never interpret a URL as a disk path.
const files = new Map<string, MediaResponse>([
    ['53008.mpd', { type: 'application/dash+xml', file: '53008.mpd' }],
    ['init-0.mp4', { type: 'video/mp4', file: 'init-0.mp4' }],
    ['init-1.mp4', { type: 'audio/mp4', file: 'init-1.mp4' }],
    ['part-0-1.m4s', { type: 'video/iso.segment', file: 'part-0-1.m4s' }],
    ['part-1-1.m4s', { type: 'audio/iso.segment', file: 'part-1-1.m4s' }],
    ['53009.mkv', { type: 'video/x-matroska', file: 'tracks.mkv' }],
]);

/** Pure response plan shared by both servers. Pass the current clock for live HLS. */
export function demoLiveResponse(
    filename: string,
    quality: unknown,
    nowMs: number,
    profile?: DemoMediaProfile
): MediaResponse {
    const fixed = files.get(filename);
    if (fixed && !profile) return fixed;
    const match = /^(\d{5})\.(ts|m3u8)$/.exec(filename);
    if (!match) return { status: 404 };
    const id = Number(match[1]);
    const hls = match[2] === 'm3u8';
    const edge = EDGE_CHANNELS.some((channel) => id === channel.id);
    const card = edge
        ? id % cardCount
        : cards[id - MARKETING_LIVE_STREAM_ID_BASE];
    if (
        card === undefined ||
        (profile && profile !== (edge ? 'edge' : 'marketing'))
    )
        return { status: 404 };
    if (id === 53013 || (id === 53012 && hls)) return { status: 403 };
    if (id === 53014)
        return { type: hls ? hlsType : 'video/mp2t', stallMs: 30_000 };
    if (id === 53015)
        return { type: 'video/mp4', body: 'Invalid synthetic media' };
    const low = id === 53010 && quality === 'low';
    if (hls) {
        const master = id === 53010 && !quality;
        return {
            type: hlsType,
            body: master ? masterPlaylist() : livePlaylist(id, low, nowMs),
        };
    }
    return {
        type: 'video/mp2t',
        file: low ? 'small.mpegts' : `card-${card}.mpegts`,
    };
}
