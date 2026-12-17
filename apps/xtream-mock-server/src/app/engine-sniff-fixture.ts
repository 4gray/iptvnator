import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Express, Request, Response } from 'express';

/**
 * Streams whose URL names the wrong container (#1959, #2429).
 *
 * The built-in web players pick their engine from the URL shape, so every
 * channel here except `redirect` and `bare-ts` reaches the wrong engine first
 * and must recover by reading the response. `redirect` and `bare-ts` already
 * play on the first attempt and guard against a fix that breaks them: a
 * Dispatcharr Redirect channel declares `output_format=mp4` and answers with
 * a 302 to MPEG-TS.
 *
 * All media is the synthetic fixture next to this file; nothing here talks
 * to a real provider. `GET /engine-sniff/playlist.m3u` lists every channel
 * for manual testing, `GET /engine-sniff/_stats` counts requests per path
 * and `POST /engine-sniff/_reset` clears the counters.
 */
export const ENGINE_SNIFF_CHANNELS = [
    {
        name: 'HLS without extension',
        path: '/engine-sniff/hls-bare/1001',
        firstEngine: 'mpegts',
        served: 'hls',
    },
    {
        name: 'HLS behind .htm',
        path: '/engine-sniff/page.htm?token=synthetic',
        firstEngine: 'native',
        served: 'hls',
    },
    {
        name: 'Dispatcharr output_format=mp4 (proxied)',
        path: '/engine-sniff/live/mp4?output_profile=2&output_format=mp4',
        firstEngine: 'mpegts',
        served: 'native',
    },
    {
        name: 'Dispatcharr output_format=m3u8 (proxied)',
        path: '/engine-sniff/live/hls?output_format=m3u8',
        firstEngine: 'mpegts',
        served: 'hls',
    },
    {
        name: 'Dispatcharr output_format=mp4 (Redirect to TS)',
        path: '/engine-sniff/live/redirect?output_format=mp4',
        firstEngine: 'mpegts',
        served: 'mpegts',
    },
    {
        name: 'MPEG-TS without extension',
        path: '/engine-sniff/live/bare-ts',
        firstEngine: 'mpegts',
        served: 'mpegts',
    },
] as const;

const FIXTURES = join(process.cwd(), 'apps/xtream-mock-server/src/fixtures');
const HLS_TYPE = 'application/vnd.apple.mpegurl';

let mpegTs: Buffer | undefined;
let mp4: Buffer | undefined;
const requestCounts = new Map<string, number>();

function fixture(name: 'live.mpegts' | 'live.mp4'): Buffer {
    if (name === 'live.mpegts') {
        return (mpegTs ??= readFileSync(join(FIXTURES, name)));
    }
    return (mp4 ??= readFileSync(join(FIXTURES, name)));
}

function hlsPlaylist(): string {
    return [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        '#EXT-X-TARGETDURATION:6',
        '#EXT-X-MEDIA-SEQUENCE:0',
        '#EXTINF:6,',
        '/engine-sniff/segment.ts',
        '#EXT-X-ENDLIST',
        '',
    ].join('\n');
}

function count(request: Request): void {
    requestCounts.set(request.path, (requestCounts.get(request.path) ?? 0) + 1);
}

function sendHls(response: Response): void {
    response.type(HLS_TYPE).send(hlsPlaylist());
}

function sendTs(response: Response): void {
    response.type('video/mp2t').send(fixture('live.mpegts'));
}

export function resetEngineSniffFixture(): void {
    requestCounts.clear();
}

export function installEngineSniffFixture(app: Express): void {
    app.use('/engine-sniff', (request, response, next) => {
        response.set('Cache-Control', 'no-store');
        if (!request.path.startsWith('/_')) count(request);
        next();
    });
    app.get('/engine-sniff/_stats', (_request, response) => {
        response.json(Object.fromEntries(requestCounts));
    });
    app.post('/engine-sniff/_reset', (_request, response) => {
        resetEngineSniffFixture();
        response.status(204).end();
    });
    app.get('/engine-sniff/playlist.m3u', (request, response) => {
        const origin = `${request.protocol}://${request.get('host')}`;
        response
            .type('audio/x-mpegurl')
            .send(
                [
                    '#EXTM3U',
                    ...ENGINE_SNIFF_CHANNELS.flatMap((channel) => [
                        `#EXTINF:-1 group-title="Engine sniff",${channel.name}`,
                        `${origin}${channel.path}`,
                    ]),
                    '',
                ].join('\n')
            );
    });
    app.get('/engine-sniff/hls-bare/:id', (_request, response) =>
        sendHls(response)
    );
    // A page-looking URL that serves a playlist, as in #1959.
    app.get('/engine-sniff/page.htm', (_request, response) =>
        sendHls(response)
    );
    app.get('/engine-sniff/live/:channel', (request, response) => {
        switch (request.params['channel']) {
            case 'mp4':
                response.type('video/mp4').send(fixture('live.mp4'));
                return;
            case 'hls':
                sendHls(response);
                return;
            case 'redirect':
                // Dispatcharr's Redirect profile answers before it reads
                // output_format, so the declaration is ignored.
                response.redirect(302, '/engine-sniff/upstream.ts');
                return;
            case 'bare-ts':
                sendTs(response);
                return;
            default:
                response.status(404).end();
        }
    });
    app.get('/engine-sniff/segment.ts', (_request, response) =>
        sendTs(response)
    );
    app.get('/engine-sniff/upstream.ts', (_request, response) =>
        sendTs(response)
    );
}
