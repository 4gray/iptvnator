import express from 'express';
import {
    ENGINE_SNIFF_CHANNELS,
    installEngineSniffFixture,
    resetEngineSniffFixture,
} from './engine-sniff-fixture.js';
import { startLoopbackServer } from './testing/http-server.fixture.js';

async function head(response: Response): Promise<Uint8Array> {
    return new Uint8Array(await response.arrayBuffer()).subarray(0, 1024);
}

function isTs(bytes: Uint8Array): boolean {
    return bytes[0] === 0x47 && bytes[188] === 0x47 && bytes[376] === 0x47;
}

describe('engine sniff fixture', () => {
    let origin: string;
    let close: () => Promise<void>;

    beforeAll(async () => {
        const app = express();
        installEngineSniffFixture(app);
        ({ origin, close } = await startLoopbackServer(app));
    });
    afterAll(() => close());
    beforeEach(() => resetEngineSniffFixture());

    it.each(ENGINE_SNIFF_CHANNELS.map((channel) => [channel.name, channel]))(
        '%s serves what it claims',
        async (_name, channel) => {
            const response = await fetch(`${origin}${channel.path}`);
            expect(response.status).toBe(200);
            const bytes = await head(response);
            const text = new TextDecoder().decode(bytes.subarray(0, 7));
            switch (channel.served) {
                case 'hls':
                    expect(text).toBe('#EXTM3U');
                    expect(response.headers.get('content-type')).toContain(
                        'mpegurl'
                    );
                    break;
                case 'native':
                    expect(new TextDecoder().decode(bytes.subarray(4, 8))).toBe(
                        'ftyp'
                    );
                    expect(response.headers.get('content-type')).toBe(
                        'video/mp4'
                    );
                    break;
                case 'mpegts':
                    expect(isTs(bytes)).toBe(true);
                    break;
            }
        }
    );

    it('redirects the declared-mp4 Redirect channel to MPEG-TS', async () => {
        const response = await fetch(
            `${origin}/engine-sniff/live/redirect?output_format=mp4`,
            { redirect: 'manual' }
        );
        expect(response.status).toBe(302);
        expect(response.headers.get('location')).toBe(
            '/engine-sniff/upstream.ts'
        );
    });

    it('lists every channel in a playable M3U with absolute URLs', async () => {
        const body = await (
            await fetch(`${origin}/engine-sniff/playlist.m3u`)
        ).text();
        expect(body.startsWith('#EXTM3U')).toBe(true);
        for (const channel of ENGINE_SNIFF_CHANNELS) {
            expect(body).toContain(`${origin}${channel.path}`);
        }
    });

    it('counts stream requests per path and resets them', async () => {
        await fetch(`${origin}/engine-sniff/live/bare-ts`);
        await fetch(`${origin}/engine-sniff/live/bare-ts`);
        await fetch(`${origin}/engine-sniff/hls-bare/1001`);
        expect(
            await (await fetch(`${origin}/engine-sniff/_stats`)).json()
        ).toEqual({
            '/live/bare-ts': 2,
            '/hls-bare/1001': 1,
        });
        await fetch(`${origin}/engine-sniff/_reset`, { method: 'POST' });
        expect(
            await (await fetch(`${origin}/engine-sniff/_stats`)).json()
        ).toEqual({});
    });
});
