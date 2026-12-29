import { createXtreamMockApp } from './server';
import {
    startLoopbackServer,
    type RunningTestServer,
} from './testing/http-server.fixture';

jest.mock('@faker-js/faker', () => ({ faker: {} }));

describe('offline demo media', () => {
    let server: RunningTestServer;
    let origin: string;

    beforeAll(async () => {
        server = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        origin = server.origin;
    });
    afterAll(async () => server.close());

    const get = (file: string) =>
        fetch(`${origin}/demo/live/${file}`, { redirect: 'error' });

    it('serves rotating HLS windows and distinct transport streams', async () => {
        const manifest = await (await get('52000.m3u8')).text();
        expect(manifest).toMatch(/^#EXTM3U\n/);
        expect(manifest).not.toContain('#EXT-X-ENDLIST');
        const segments = manifest
            .split('\n')
            .filter((s) => s.startsWith('52000.ts?segment='));
        expect(new Set(segments).size).toBe(4);
        const first = Buffer.from(await (await get(segments[0])).arrayBuffer());
        const cards = [first];
        for (let id = 52001; id <= 52007; id++) {
            const clip = Buffer.from(
                await (await get(`${id}.ts`)).arrayBuffer()
            );
            expect(cards.some((card) => card.equals(clip))).toBe(false);
            cards.push(clip);
        }
        for (const clip of cards) {
            expect(clip.length % 188).toBe(0);
            expect(clip[188]).toBe(0x47);
        }
    });

    it('advertises two distinct HLS renditions with reachable local segments', async () => {
        const manifest = await (await get('53010.m3u8')).text();
        expect(manifest).toContain('RESOLUTION=160x90');
        expect(manifest).toContain('RESOLUTION=320x180');
        const variants = manifest
            .split('\n')
            .filter((s) => s.startsWith('53010.'));
        const sizes = new Set<number>();
        for (const variant of variants) {
            const playlist = await (await get(variant)).text();
            const file = playlist
                .split('\n')
                .find((s) => s.startsWith('53010.ts?'));
            if (!file) throw new Error('Missing rendition segment');
            sizes.add((await (await get(file)).arrayBuffer()).byteLength);
        }
        expect(sizes.size).toBe(2);
    });

    it('serves DASH initialization and media fragments, Matroska and seekable VOD', async () => {
        const manifest = await (await get('53008.mpd')).text();
        expect(manifest).toContain('codecs="vp09');
        expect(manifest).toContain('codecs="opus"');
        for (const file of [
            'init-0.mp4',
            'init-1.mp4',
            'part-0-1.m4s',
            'part-1-1.m4s',
            '53009.mkv',
        ]) {
            const response = await get(file);
            expect(response.status).toBe(200);
            expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(
                500
            );
        }
        const partial = await fetch(`${origin}/demo/movie/63000.mp4`, {
            headers: { Range: 'bytes=4-7' },
        });
        expect(partial.status).toBe(206);
        expect(await partial.text()).toBe('ftyp');
    });

    it('serves the missing-metadata movie only for its declared id and container', async () => {
        for (const suffix of ['63000.mkv', '63001.mp4']) {
            expect(
                (
                    await fetch(`${origin}/movie/edge/edge/${suffix}`, {
                        redirect: 'error',
                    })
                ).status
            ).toBe(404);
        }
        const movie = await fetch(`${origin}/movie/edge/edge/63000.mp4`, {
            headers: { Range: 'bytes=4-7' },
            redirect: 'error',
        });
        expect(movie.status).toBe(206);
        expect(await movie.text()).toBe('ftyp');
    });

    it('keeps failures opt-in and does not expose arbitrary files', async () => {
        for (const file of ['53012.m3u8', '53013.m3u8', '53013.ts'])
            expect((await get(file)).status).toBe(403);
        const fallback = await get('53012.ts');
        expect(fallback.status).toBe(200);
        expect((await fallback.arrayBuffer()).byteLength).toBeGreaterThan(188);
        const corrupt = await get('53015.m3u8');
        expect(corrupt.headers.get('content-type')).toContain('video/mp4');
        expect(await corrupt.text()).toContain('Invalid synthetic media');
        for (const file of ['generate.mjs', 'nonsense.ts', '99999.ts'])
            expect((await get(file)).status).toBe(404);
        expect(
            (await fetch(`${origin}/live/marketing/marketing/53014.ts`)).status
        ).toBe(404);
        const controller = new AbortController();
        const stalled = await fetch(`${origin}/demo/live/53014.ts`, {
            signal: controller.signal,
        });
        expect(stalled.headers.get('content-type')).toContain('video/mp2t');
        const body = stalled.arrayBuffer();
        controller.abort();
        await expect(body).rejects.toMatchObject({ name: 'AbortError' });
    });
});
