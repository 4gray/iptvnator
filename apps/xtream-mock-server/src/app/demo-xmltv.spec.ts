import { gunzipSync } from 'node:zlib';
import { MARKETING_LIVE_CHANNELS } from '@iptvnator/shared/marketing-fixtures';
import { createXtreamMockApp } from './server';
import { startLoopbackServer } from './testing/http-server.fixture';

jest.mock('@faker-js/faker', () => ({ faker: {} }));

it('serves the advertised playlist, local streams and matching guide on the request origin', async () => {
    const server = await startLoopbackServer(
        createXtreamMockApp({ host: '127.0.0.1', port: 0 })
    );
    try {
        const { origin } = server;
        const playlist = await fetch(`${origin}/demo/channels.m3u8`);
        expect(playlist.status).toBe(200);
        expect(playlist.headers.get('content-type')).toContain(
            'audio/x-mpegurl'
        );
        const text = await playlist.text();
        expect(
            text.startsWith(`#EXTM3U x-tvg-url="${origin}/demo/guide.xml"\n`)
        ).toBe(true);
        const ids = [...text.matchAll(/tvg-id="([^"]+)"/g)].map(([, id]) => id);
        expect(ids).toHaveLength(MARKETING_LIVE_CHANNELS.length);
        const manual = await fetch(`${origin}/demo/manual.m3u8`);
        expect(manual.status).toBe(200);
        const manualText = await manual.text();
        expect(manualText.startsWith('#EXTM3U\n')).toBe(true);
        expect(manualText).toContain('tvg-id="demo-1" tvg-name="Aurora Local"');
        expect(manualText.match(/#EXTINF:/g)).toHaveLength(ids.length);
        const compressed = await fetch(`${origin}/demo/guide.xml.gz`);
        expect(compressed.status).toBe(200);
        expect(compressed.headers.get('content-type')).toContain(
            'application/gzip'
        );
        const guide = gunzipSync(await compressed.arrayBuffer()).toString(
            'utf8'
        );
        expect(
            [...guide.matchAll(/<channel id="([^"]+)"/g)].map(([, id]) => id)
        ).toEqual(ids);
        expect(guide).toContain('<category>Sports</category>');
        const posters = new Set(
            [
                ...guide.matchAll(
                    /<icon src="([^"]+\/poster\/[^"]+\.webp)" \/>/g
                ),
            ].map(([, url]) => url)
        );
        expect(posters.size).toBe(24);
        for (const url of posters) {
            expect(new URL(url).origin).toBe(origin);
            const poster = await fetch(url, { redirect: 'error' });
            expect(poster.headers.get('content-type')).toBe('image/webp');
            expect((await poster.arrayBuffer()).byteLength).toBeGreaterThan(
                500
            );
        }
        const streams = text
            .split('\n')
            .filter((line) => line.startsWith('http'));
        expect(streams).toHaveLength(ids.length);
        const manifest = await fetch(streams[streams.length - 1], {
            redirect: 'error',
        });
        expect(manifest.headers.get('content-type')).toContain('mpegurl');
        const playlistText = await manifest.text();
        expect(playlistText).not.toContain('#EXT-X-ENDLIST');
        const segment = playlistText
            .split('\n')
            .find((line) => line && !line.startsWith('#'));
        if (!segment) throw new Error('Empty HLS playlist');
        const url = new URL(segment, manifest.url);
        expect(url.origin).toBe(origin);
        const video = await fetch(url, {
            redirect: 'manual',
        });
        expect(video.status).toBe(200);
        expect(video.headers.get('content-type')).toContain('video/mp2t');
        expect(new Uint8Array(await video.arrayBuffer())[0]).toBe(0x47);
    } finally {
        await server.close();
    }
});

it('keeps new demo imports out of the performance fixture', async () => {
    const server = await startLoopbackServer(
        createXtreamMockApp({
            host: '127.0.0.1',
            port: 0,
            control: { enabled: true, token: 'test-token' },
        })
    );
    try {
        for (const path of [
            'channels.m3u8',
            'manual.m3u8',
            'edge.m3u8',
            'edge.xml',
            'guide.xml.gz',
            'live/52000.ts',
            'live/52000.m3u8',
            'live/53008.mpd',
        ]) {
            expect((await fetch(`${server.origin}/demo/${path}`)).status).toBe(
                404
            );
        }
    } finally {
        await server.close();
    }
});
