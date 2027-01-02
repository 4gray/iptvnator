import { spawn, spawnSync } from 'node:child_process';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { createWebBackendApp } from '../web-backend-app';
import { ProviderTargetRegistry } from '../provider-target-registry';
import {
    AUDIO_CONVERSION_ARGS,
    type AudioConversionOptions,
    type SpawnConverter,
} from './audio-conversion-config';

/** Stands in for FFmpeg: passes standard input through, upper-cased. */
const echoConverter: SpawnConverter = () =>
    spawn(
        process.execPath,
        [
            '-e',
            "process.stdin.on('data',d=>process.stdout.write(String(d).toUpperCase()));process.stdin.on('end',()=>process.exit(0))",
        ],
        { stdio: ['pipe', 'pipe', 'pipe'] }
    );

const failingConverter: SpawnConverter = () =>
    spawn(process.execPath, ['-e', 'process.exit(1)'], {
        stdio: ['pipe', 'pipe', 'pipe'],
    });

function listen(server: Server): Promise<string> {
    return new Promise((resolve) =>
        server.listen(0, '127.0.0.1', () =>
            resolve(
                `http://127.0.0.1:${(server.address() as AddressInfo).port}`
            )
        )
    );
}

describe('audio conversion route', () => {
    const servers: Server[] = [];
    let providerOrigin = '';
    let holdOpen = false;
    let providerClosed = 0;

    async function backend(
        audioConversion: AudioConversionOptions,
        path = '/live/stream.ts',
        allowPrivateNetworkTargets = true
    ) {
        const providerTargets = new ProviderTargetRegistry();
        const app = createWebBackendApp({
            allowPrivateNetworkTargets,
            audioConversion,
            providerTargets,
        });
        const server = createServer(app);
        servers.push(server);
        const origin = await listen(server);
        const targetId = providerTargets.register(
            new URL(`${providerOrigin}${path}`)
        );
        const play = async (init?: RequestInit) => {
            const issued = await fetch(`${origin}/stream/audio/tickets`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ targetId }),
            });
            if (!issued.ok) return issued;
            const { ticket } = (await issued.json()) as { ticket: string };
            return fetch(`${origin}/stream/audio/play/${ticket}`, init);
        };
        return { origin, targetId, play };
    }

    async function providerHungUp(): Promise<void> {
        for (let i = 0; i < 100 && providerClosed === 0; i++) {
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        expect(providerClosed).toBeGreaterThan(0);
    }

    beforeEach(async () => {
        holdOpen = false;
        providerClosed = 0;
        const provider = createServer((req, res) => {
            res.once('close', () => providerClosed++);
            if (req.url === '/moved') {
                res.writeHead(302, { Location: '/live/stream.ts' }).end();
                return;
            }
            res.writeHead(200, { 'Content-Type': 'video/mp2t' });
            res.write('picture and sound');
            if (!holdOpen) res.end();
        });
        servers.push(provider);
        providerOrigin = await listen(provider);
    });

    afterEach(async () => {
        await Promise.all(
            servers.splice(0).map(
                (server) =>
                    new Promise((resolve) => {
                        server.closeAllConnections();
                        server.close(resolve);
                    })
            )
        );
    });

    it('relays the provider stream through the converter', async () => {
        const { play } = await backend({
            probe: async () => true,
            spawn: echoConverter,
        });

        const response = await play();

        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toBe('video/mp2t');
        expect(response.headers.get('x-accel-buffering')).toBe('no');
        expect(await response.text()).toBe('PICTURE AND SOUND');
    });

    it('follows a provider redirect', async () => {
        const { play } = await backend(
            { probe: async () => true, spawn: echoConverter },
            '/moved'
        );

        const response = await play();

        expect(await response.text()).toBe('PICTURE AND SOUND');
    });

    it('does not read a private address the URL policy forbids', async () => {
        const { play } = await backend(
            { probe: async () => true, spawn: echoConverter },
            '/live/stream.ts',
            false
        );

        const response = await play();

        expect(response.status).toBe(502);
        expect(providerClosed).toBe(0);
    });

    it('reports whether conversion is available', async () => {
        const on = await backend({ probe: async () => true });
        const off = await backend({ probe: async () => false });
        const disabled = await backend({
            maxConversions: 0,
            probe: async () => true,
        });

        expect(
            await (await fetch(`${on.origin}/stream/audio/status`)).json()
        ).toEqual({ available: true, maxConversions: 2 });
        expect(
            await (await fetch(`${off.origin}/stream/audio/status`)).json()
        ).toEqual({ available: false, maxConversions: 2 });
        expect(
            await (await fetch(`${disabled.origin}/stream/audio/status`)).json()
        ).toEqual({ available: false, maxConversions: 0 });
    });

    it('refuses when FFmpeg is missing', async () => {
        const { play } = await backend({
            probe: async () => false,
            spawn: echoConverter,
        });

        const response = await play();

        expect(response.status).toBe(503);
        expect(await response.json()).toEqual({
            code: 'audio_conversion_unavailable',
            status: 503,
        });
    });

    it('issues a ticket only for a registered target, and it expires unused', async () => {
        let clock = 1_000;
        const { origin, targetId } = await backend({
            probe: async () => true,
            spawn: echoConverter,
            now: () => clock,
        });
        const issue = (body: unknown) =>
            fetch(`${origin}/stream/audio/tickets`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            });

        expect((await issue({ targetId: 'nope' })).status).toBe(404);
        expect((await issue({ url: providerOrigin })).status).toBe(404);
        const { ticket } = (await (await issue({ targetId })).json()) as {
            ticket: string;
        };
        const play = async () => {
            const response = await fetch(
                `${origin}/stream/audio/play/${ticket}`
            );
            // A long viewing: the ticket's idle time starts only when the
            // conversion ends, so it is not used up while it plays.
            clock += 120 * 60_000;
            await response.text();
            // The server notices the disconnect a moment later.
            await new Promise((resolve) => setTimeout(resolve, 50));
            return response.status;
        };

        expect(await play()).toBe(200);
        // A reconnect of the same player within the ticket's idle time.
        clock += 29 * 60_000;
        expect(await play()).toBe(200);
        clock += 31 * 60_000;
        expect(await play()).toBe(404);
        expect((await fetch(`${origin}/stream/audio/play/guess`)).status).toBe(
            404
        );
    });

    it('answers 502 when the converter produces nothing', async () => {
        const { play } = await backend({
            probe: async () => true,
            spawn: failingConverter,
        });

        const response = await play();

        expect(response.status).toBe(502);
        expect(await response.json()).toEqual({
            code: 'audio_conversion_failed',
            status: 502,
        });
    });

    it('limits conversions and frees the place when the viewer leaves', async () => {
        holdOpen = true;
        const { play } = await backend({
            maxConversions: 1,
            probe: async () => true,
            spawn: echoConverter,
        });
        const viewer = new AbortController();
        const first = await play({ signal: viewer.signal });
        expect(first.status).toBe(200);

        const second = await play();
        expect(second.status).toBe(429);
        expect(await second.json()).toEqual({
            code: 'audio_conversion_busy',
            status: 429,
        });

        viewer.abort();
        await providerHungUp();
        holdOpen = false;
        const third = await play();
        expect(third.status).toBe(200);
        await third.text();
    });

    it('gives up a provider that stops sending', async () => {
        holdOpen = true;
        const { play } = await backend({
            idleTimeoutMs: 200,
            probe: async () => true,
            spawn: echoConverter,
        });

        const response = await play();

        expect(await response.text()).toBe('PICTURE AND SOUND');
        await providerHungUp();
    });

    const ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
    (ffmpeg ? it : it.skip)(
        'turns AC-3 sound into AAC and keeps the picture with real FFmpeg',
        async () => {
            const sample = spawnSync(
                'ffmpeg',
                [
                    '-hide_banner',
                    '-loglevel',
                    'error',
                    '-f',
                    'lavfi',
                    '-i',
                    'testsrc2=size=160x90:rate=25',
                    '-f',
                    'lavfi',
                    '-i',
                    'sine=frequency=440:sample_rate=48000',
                    '-t',
                    '2',
                    '-c:v',
                    'mpeg2video',
                    '-c:a',
                    'ac3',
                    '-f',
                    'mpegts',
                    'pipe:1',
                ],
                { maxBuffer: 64 * 1024 * 1024 }
            ).stdout;
            const provider = createServer((_req, res) => res.end(sample));
            servers.push(provider);
            providerOrigin = await listen(provider);
            const { play } = await backend({});

            const response = await play();
            const converted = Buffer.from(await response.arrayBuffer());
            const probe = spawnSync(
                'ffprobe',
                [
                    '-v',
                    'error',
                    '-show_entries',
                    'stream=codec_name,channels',
                    '-of',
                    'csv=p=0',
                    '-f',
                    'mpegts',
                    'pipe:0',
                ],
                { input: converted }
            ).stdout.toString();

            expect(response.status).toBe(200);
            expect(probe).toContain('mpeg2video');
            expect(probe).toContain('aac,2');
            expect(AUDIO_CONVERSION_ARGS).toContain('copy');
        },
        30_000
    );
});
