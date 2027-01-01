import express, {
    type Express,
    type RequestHandler,
    type Response,
} from 'express';
import { randomBytes } from 'node:crypto';
import type { Readable } from 'node:stream';
import { createLogger } from '@iptvnator/shared/logging';
import {
    AUDIO_CONVERSION_ARGS,
    AUDIO_CONVERSION_IDLE_TIMEOUT_MS,
    audioConversionFfmpegPath,
    audioConversionLimit,
    probeFfmpeg,
    spawnConverter,
    type AudioConversionOptions,
} from './audio-conversion-config';
import { AUDIO_CONVERSION_PLAY_PATH } from './audio-conversion-path';

const logger = createLogger('web-backend-audio');

const TICKET_TTL_MS = 30 * 60_000;
const MAX_TICKETS = 64;

export interface AudioConversionDeps {
    readonly cors: RequestHandler;
    /** The provider URL registered under `targetId`. */
    readonly target: (targetId: string) => URL | undefined;
    readonly openStream: (
        url: string,
        signal: AbortSignal
    ) => Promise<{ readonly data: Readable }>;
    readonly options?: AudioConversionOptions;
}

function refuse(res: Response, status: number, code: string): void {
    res.status(status).json({ code, status });
}

/**
 * Relays a registered provider stream through FFmpeg: the picture is copied,
 * the sound becomes stereo AAC. `POST /stream/audio/tickets` (behind the
 * access guard) trades a `targetId` for a ticket, and
 * `GET /stream/audio/play/<ticket>` plays it, so a media element needs no
 * `Authorization` header. The provider is read by this server's validated
 * client, never by FFmpeg, so the URL policy holds for every hop. Nothing
 * about the stream is logged.
 */
export function mountAudioConversion(
    app: Express,
    deps: AudioConversionDeps
): void {
    const options = deps.options ?? {};
    const command = audioConversionFfmpegPath(options);
    const start = options.spawn ?? spawnConverter;
    const limit = audioConversionLimit(options);
    const idleMs = options.idleTimeoutMs ?? AUDIO_CONVERSION_IDLE_TIMEOUT_MS;
    let available: Promise<boolean> | null = null;
    const isAvailable = () =>
        (available ??=
            limit > 0
                ? (options.probe?.() ?? probeFfmpeg(command, start))
                : Promise.resolve(false));
    let running = 0;

    app.get('/stream/audio/status', deps.cors, async (_req, res) => {
        res.set('Cache-Control', 'no-store').json({
            available: await isAvailable(),
            maxConversions: limit,
        });
    });

    const now = options.now ?? Date.now;
    const tickets = new Map<string, { readonly url: URL; expires: number }>();
    app.options('/stream/audio/tickets', deps.cors);
    app.post(
        '/stream/audio/tickets',
        deps.cors,
        express.json({ limit: '4kb' }),
        async (req, res) => {
            if (!(await isAvailable())) {
                refuse(res, 503, 'audio_conversion_unavailable');
                return;
            }
            const targetId: unknown = req.body?.targetId;
            const url =
                typeof targetId === 'string' ? deps.target(targetId) : null;
            if (!url) {
                refuse(res, 404, 'PROVIDER_TARGET_NOT_FOUND');
                return;
            }
            for (const [id, entry] of tickets) {
                if (entry.expires <= now() || tickets.size >= MAX_TICKETS)
                    tickets.delete(id);
            }
            const ticket = randomBytes(32).toString('base64url');
            tickets.set(ticket, { url, expires: now() + TICKET_TTL_MS });
            res.set('Cache-Control', 'no-store').json({ ticket });
        }
    );

    app.get(
        `${AUDIO_CONVERSION_PLAY_PATH}:ticket`,
        deps.cors,
        async (req, res) => {
            const ticket = String(req.params['ticket']);
            const entry = tickets.get(ticket);
            if (!entry || entry.expires <= now()) {
                tickets.delete(ticket);
                refuse(res, 404, 'audio_conversion_ticket_unknown');
                return;
            }
            // A player reconnects on its own: a ticket lives while in use.
            entry.expires = now() + TICKET_TTL_MS;
            const url = entry.url;
            if (running >= limit) {
                refuse(res, 429, 'audio_conversion_busy');
                return;
            }
            running++;
            const upstream = new AbortController();
            let source: Readable | null = null;
            let child: ReturnType<typeof start> | null = null;
            let idle: ReturnType<typeof setTimeout> | null = null;
            let released = false;
            const release = () => {
                if (released) return;
                released = true;
                running--;
                if (idle) clearTimeout(idle);
                upstream.abort();
                source?.destroy();
                child?.kill('SIGKILL');
            };
            res.once('close', release);
            const fail = () => {
                release();
                if (!res.headersSent)
                    refuse(res, 502, 'audio_conversion_failed');
                else res.end();
            };
            const touch = () => {
                if (idle) clearTimeout(idle);
                idle = setTimeout(fail, idleMs);
            };

            try {
                source = (await deps.openStream(url.href, upstream.signal))
                    .data;
            } catch {
                fail();
                return;
            }
            if (released) {
                source.destroy();
                return;
            }
            try {
                child = start(command, AUDIO_CONVERSION_ARGS);
            } catch {
                fail();
                return;
            }
            const converter = child;
            converter.once('error', () => {
                logger.warn('The audio converter could not be started');
                fail();
            });
            converter.stderr.resume();
            // A closed converter input is reported through its exit.
            converter.stdin.on('error', () => undefined);
            source.on('data', touch);
            source.once('error', () => converter.stdin.end());
            source.pipe(converter.stdin);
            touch();

            converter.stdout.once('data', (first: Buffer) => {
                if (released) return;
                res.status(200).set({
                    'Content-Type': 'video/mp2t',
                    'Cache-Control': 'no-store',
                    // The bundled nginx must pass the stream on as it arrives.
                    'X-Accel-Buffering': 'no',
                });
                res.write(first);
                converter.stdout.pipe(res);
            });
            // `close` follows the last output byte; the pipe then ends the reply.
            converter.once('close', () => {
                if (!released && !res.headersSent) fail();
            });
        }
    );
}
