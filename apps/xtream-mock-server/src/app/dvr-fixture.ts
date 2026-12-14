import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Express, Request, Response } from 'express';
import type { RawCategory } from './generators/categories.generator.js';
import {
    buildEpgListing,
    buildLiveStream,
    type RawEpgListing,
    type RawLiveStream,
} from './generators/live.generator.js';

const LIVE_MPEGTS_PATH = join(
    process.cwd(),
    'apps/xtream-mock-server/src/fixtures/live.mpegts'
);
const DVR_TS_TRICKLE_INTERVAL_MS = 250;
const DVR_TS_MAX_CHUNKS = 240;

let cachedLiveTsBuffer: Buffer | null = null;

function getLiveTsBuffer(): Buffer {
    if (!cachedLiveTsBuffer) {
        cachedLiveTsBuffer = readFileSync(LIVE_MPEGTS_PATH);
    }
    return cachedLiveTsBuffer;
}

export function buildDvrFixture(): {
    liveCategories: RawCategory[];
    liveStreams: RawLiveStream[];
    epgListingsByStreamId: Map<number, RawEpgListing[]>;
} {
    const categoryId = '201';
    const liveCategories: RawCategory[] = [
        {
            category_id: categoryId,
            category_name: 'DVR Channels',
            parent_id: 0,
        },
    ];

    const liveStreams: RawLiveStream[] = [
        buildLiveStream({
            num: 1,
            name: 'DVR News',
            streamId: 20_000,
            categoryId,
            tvArchive: 0,
            tvArchiveDuration: 0,
        }),
        buildLiveStream({
            num: 2,
            name: 'DVR Sports',
            streamId: 20_001,
            categoryId,
            tvArchive: 0,
            tvArchiveDuration: 0,
        }),
    ];

    const epgListingsByStreamId = new Map<number, RawEpgListing[]>();
    for (const stream of liveStreams) {
        epgListingsByStreamId.set(
            stream.stream_id,
            buildDvrChannelEpg(stream.stream_id, stream.name)
        );
    }

    return {
        liveCategories,
        liveStreams,
        epgListingsByStreamId,
    };
}

function buildDvrChannelEpg(
    streamId: number,
    channelLabel: string
): RawEpgListing[] {
    const now = Math.floor(Date.now() / 1000);
    const channelId = `channel-${streamId}.mock`;

    const slots = [
        {
            id: `${streamId}-now`,
            title: `${channelLabel} Live Bulletin`,
            description: 'Currently broadcasting programme for DVR testing.',
            startTimestamp: now - 15 * 60,
            stopTimestamp: now + 45 * 60,
        },
        {
            id: `${streamId}-future`,
            title: `${channelLabel} Upcoming Show`,
            description: 'Upcoming programme for scheduled DVR E2E testing.',
            startTimestamp: now + 60 * 60,
            stopTimestamp: now + 120 * 60,
        },
        {
            id: `${streamId}-later`,
            title: `${channelLabel} Late Edition`,
            description: 'Later programme slot for timeline schedule coverage.',
            startTimestamp: now + 120 * 60,
            stopTimestamp: now + 180 * 60,
        },
    ];

    return slots.map((slot) =>
        buildEpgListing({
            id: slot.id,
            epgId: channelId,
            title: slot.title,
            description: slot.description,
            startTimestamp: slot.startTimestamp,
            stopTimestamp: slot.stopTimestamp,
            channelId,
        })
    );
}

function streamContinuousMpegTs(request: Request, response: Response): void {
    const tsChunk = getLiveTsBuffer();
    let chunksSent = 0;
    let closed = false;
    let timer: NodeJS.Timeout | undefined;

    const cleanup = () => {
        if (closed) return;
        closed = true;
        if (timer) {
            clearTimeout(timer);
            timer = undefined;
        }
        request.off('close', cleanup);
        response.off('close', cleanup);
        response.off('finish', cleanup);
        response.off('drain', scheduleNext);
    };

    const scheduleNext = () => {
        if (!closed && !timer && chunksSent < DVR_TS_MAX_CHUNKS) {
            timer = setTimeout(sendNext, DVR_TS_TRICKLE_INTERVAL_MS);
        }
    };

    const sendNext = () => {
        timer = undefined;
        if (closed || response.destroyed || response.writableEnded) {
            cleanup();
            return;
        }
        chunksSent += 1;
        const canContinue = response.write(tsChunk);
        if (chunksSent >= DVR_TS_MAX_CHUNKS) {
            response.end();
            cleanup();
            return;
        }
        if (canContinue) {
            scheduleNext();
        } else {
            response.once('drain', scheduleNext);
        }
    };

    request.once('close', cleanup);
    response.once('close', cleanup);
    response.once('finish', cleanup);
    response
        .status(200)
        .type('video/mp2t')
        .set('Cache-Control', 'no-store')
        .flushHeaders();
    sendNext();
}

/**
 * Installs continuous local MPEG-TS and live HLS routes for the `dvr:dvr`
 * Xtream scenario so Video.js playback and `DvrService` capture run locally
 * without hitting external URLs or reaching premature EOF.
 */
export function installDvrFixture(app: Express): void {
    app.get('/live/dvr/dvr/:file', (request, response) => {
        const file = String(request.params['file'] ?? '');
        response.set('Cache-Control', 'no-store');

        if (file.endsWith('.m3u8')) {
            const mediaSeq = Math.floor(Date.now() / 2000);
            response
                .type('application/vnd.apple.mpegurl')
                .send(
                    [
                        '#EXTM3U',
                        '#EXT-X-VERSION:3',
                        '#EXT-X-TARGETDURATION:2',
                        `#EXT-X-MEDIA-SEQUENCE:${mediaSeq}`,
                        '#EXTINF:2.0,',
                        `seg-${mediaSeq}.ts`,
                        '#EXTINF:2.0,',
                        `seg-${mediaSeq + 1}.ts`,
                        '#EXTINF:2.0,',
                        `seg-${mediaSeq + 2}.ts`,
                        '',
                    ].join('\n')
                );
            return;
        }

        if (/^seg-\d+\.ts$/i.test(file)) {
            response.type('video/mp2t').send(getLiveTsBuffer());
            return;
        }

        if (file.endsWith('.ts')) {
            streamContinuousMpegTs(request, response);
            return;
        }

        response.status(404).end();
    });
}
