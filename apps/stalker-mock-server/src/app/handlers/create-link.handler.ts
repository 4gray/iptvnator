import { Request, Response } from 'express';
import {
    EDGE_MOVIE,
    MARKETING_LIVE_STREAM_ID_BASE,
    edgeMediaExtension,
} from '@iptvnator/shared/marketing-fixtures';
import { resolveStreamUrl } from '../data-generator.js';
import { MARKETING_CHANNEL_ID_BASE } from '../marketing-live.generator.js';
import { buildRequestOrigin } from '../marketing-poster-url.js';
import { extractMac } from '../request-mac.js';
import { getScenario } from '../scenarios.js';

function demoMediaPath(cmd: string, type: unknown, edge: boolean): string {
    if (type === 'radio') return '/stream/audio.mp4';
    if (edge && type === 'vod') return `/demo/movie/${EDGE_MOVIE.id}.mp4`;
    if (type === 'itv') {
        const match = /^ffrt4:\/\/(?:ch\/live|channel)\/(\d+)\/index\./.exec(
            cmd
        );
        if (match) {
            const id = Number(match[1]);
            if (edge) return `/demo/live/${id}.${edgeMediaExtension(id)}`;
            const streamId =
                MARKETING_LIVE_STREAM_ID_BASE + id - MARKETING_CHANNEL_ID_BASE;
            return `/demo/live/${streamId}.m3u8`;
        }
    }
    return '/stream/tv-video.webm';
}

/**
 * Stalker create_link — returns a playable stream URL.
 *
 * Query params:
 *   cmd: the ffrt4:// or similar command from the content item
 *   type: itv | vod | series | radio
 */
export function handleCreateLink(req: Request, res: Response): void {
    const mac = extractMac(req);
    const cmd = (req.query['cmd'] as string) ?? '';

    // Use a stable index derived from the cmd string so the same item
    // always returns the same test stream URL.
    const itemIndex = cmd
        .split('')
        .reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
    // The /stalker proxy route dispatches a synthetic request without
    // Express' .get(), so fall back to the Host header there instead of
    // crashing — the gated scenario is only meaningful for direct clients
    // that can attach credentials to media requests anyway.
    const requestOrigin =
        typeof req.get === 'function'
            ? buildRequestOrigin(req)
            : `http://${req.headers['host'] ?? 'localhost:3210'}`;
    // Radio plays in an <audio> element, which needs a fixture with an audio
    // track; ITV/VOD get the video fixture.
    const gatedFile = req.query['type'] === 'radio' ? 'audio.mp4' : 'video.mp4';
    const scenario = getScenario(mac);
    const streamUrl =
        scenario.marketingFixture || scenario.edgeFixture
            ? requestOrigin +
              demoMediaPath(cmd, req.query['type'], !!scenario.edgeFixture)
            : scenario.tvLazySeriesFixture
              ? `${requestOrigin}/stream/tv-video.webm`
              : scenario.rejectsQtEmbeddedStreamUa
                ? `${requestOrigin}/stream/mag-ua/video.mp4`
                : scenario.gatedStream
                  ? `${requestOrigin}/stream/gated/${gatedFile}`
                  : req.query['type'] === 'radio'
                    ? `${requestOrigin}/stream/audio.mp4`
                    : resolveStreamUrl(cmd, itemIndex);

    console.log(`[create_link] MAC=${mac} cmd=${cmd} → ${streamUrl}`);

    res.json({
        js: {
            cmd: streamUrl,
            streamer_id: '1',
            load: '',
            error: '',
            // Mock-only diagnostics (absent from real portal responses): what
            // this request actually delivered after Express' single query
            // decode — the same view a PHP portal gets from $_GET. E2E uses
            // them to pin the cmd wire contract (no double-encoding, no
            // query-parameter injection through cmd).
            cmd_received: cmd,
            query_keys_received: Object.keys(req.query).sort(),
        },
    });
}
