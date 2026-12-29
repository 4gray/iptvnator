import { once } from 'node:events';
import express from 'express';
import { installDemoMediaRoutes } from './demo-media';

it('plays the standalone portal without Xtream and releases a cancelled stream', async () => {
    const app = express();
    installDemoMediaRoutes(app);
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
        const address = server.address();
        if (!address || typeof address === 'string')
            throw new Error('Expected HTTP port');
        const get = (path: string, signal?: AbortSignal) =>
            fetch(`http://127.0.0.1:${address.port}${path}`, {
                redirect: 'error',
                signal,
            });
        const manifest = await (await get('/demo/live/52071.m3u8')).text();
        const segment = manifest
            .split('\n')
            .find((line) => line.startsWith('52071.ts?'));
        if (!segment) throw new Error('Expected a local segment');
        const video = await get('/demo/live/' + segment);
        expect(video.headers.get('content-type')).toContain('video/mp2t');
        expect(new Uint8Array(await video.arrayBuffer())[0]).toBe(0x47);
        expect((await get('/demo/live/53012.m3u8')).status).toBe(403);
        expect((await get('/demo/live/53012.ts')).status).toBe(200);
        expect((await get('/demo/live/99999.ts')).status).toBe(404);
        expect(
            (await get('/demo/movie/63000.mp4')).headers.get('content-type')
        ).toContain('video/mp4');
        expect((await get('/assets/edge/logo/53002.svg')).status).toBe(404);
        const controller = new AbortController();
        const stalled = await get('/demo/live/53014.m3u8', controller.signal);
        const pending = stalled.text();
        controller.abort();
        await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    } finally {
        const stopped = once(server, 'close');
        server.close();
        server.closeAllConnections();
        await stopped;
    }
});
