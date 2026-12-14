import { getPortalData, resetAll } from './data-store.js';
import { createXtreamMockApp } from './server.js';
import { startLoopbackServer } from './testing/http-server.fixture.js';

jest.mock('@faker-js/faker', () => ({
    faker: {
        seed: jest.fn(),
        company: {
            catchPhrase: () => 'Fixture value',
            name: () => 'Fixture value',
        },
        date: {
            past: () => new Date('2020-01-01T00:00:00.000Z'),
            recent: () => new Date('2020-01-01T00:00:00.000Z'),
        },
        location: { country: () => 'Fixture value' },
        lorem: {
            paragraph: () => 'Fixture value',
            sentence: () => 'Fixture value',
            words: () => 'Fixture value',
        },
        music: {
            genre: () => 'Fixture value',
            songName: () => 'Fixture value',
        },
        number: {
            int: ({ min = 0 }: { min?: number }) => min,
        },
        person: { fullName: () => 'Fixture value' },
    },
}));

describe('DVR mock fixture (dvr:dvr)', () => {
    afterEach(() => {
        resetAll();
    });

    it('provides deterministic live channels and now/future EPG slots', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        try {
            const streamsRes = await fetch(
                `${running.origin}/player_api.php?username=dvr&password=dvr&action=get_live_streams`
            );
            expect(streamsRes.status).toBe(200);
            const streams = (await streamsRes.json()) as Array<{
                stream_id: number;
                name: string;
            }>;
            expect(streams.map((s) => s.name)).toEqual([
                'DVR News',
                'DVR Sports',
            ]);

            const shortEpgRes = await fetch(
                `${running.origin}/player_api.php?username=dvr&password=dvr&action=get_short_epg&stream_id=${streams[0].stream_id}`
            );
            expect(shortEpgRes.status).toBe(200);
            const shortEpg = (await shortEpgRes.json()) as {
                epg_listings: Array<{
                    title: string;
                    start_timestamp: string;
                    stop_timestamp: string;
                }>;
            };
            const titles = shortEpg.epg_listings.map((item) =>
                Buffer.from(item.title, 'base64').toString('utf8')
            );
            expect(titles).toContain('DVR News Live Bulletin');
            expect(titles).toContain('DVR News Upcoming Show');

            const now = Math.floor(Date.now() / 1000);
            const currentSlot = shortEpg.epg_listings[0];
            const futureSlot = shortEpg.epg_listings[1];
            expect(Number(currentSlot.start_timestamp)).toBeLessThanOrEqual(now);
            expect(Number(currentSlot.stop_timestamp)).toBeGreaterThan(now);
            expect(Number(futureSlot.start_timestamp)).toBeGreaterThan(now);

            const portal = getPortalData('dvr', 'dvr');
            expect(portal.epgListingsByStreamId.get(20_000)?.length).toBe(3);
            expect(portal.epgListingsByStreamId.get(20_001)?.length).toBe(3);
        } finally {
            await running.close();
        }
    });

    it('serves live HLS playlist/segments and continuous MPEG-TS for dvr:dvr', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        try {
            const base = `${running.origin}/live/dvr/dvr`;
            const playlistRes = await fetch(`${base}/20000.m3u8`);
            expect(playlistRes.status).toBe(200);
            const playlistText = await playlistRes.text();
            expect(playlistText).toContain('#EXTM3U');
            expect(playlistText).not.toContain('#EXT-X-ENDLIST');
            const segMatch = playlistText.match(/seg-\d+\.ts/);
            expect(segMatch).not.toBeNull();

            const segRes = await fetch(`${base}/${segMatch?.[0]}`);
            expect(segRes.status).toBe(200);
            const segBytes = await segRes.arrayBuffer();
            expect(segBytes.byteLength).toBeGreaterThan(0);

            const controller = new AbortController();
            const tsRes = await fetch(`${base}/20000.ts`, {
                signal: controller.signal,
            });
            expect(tsRes.status).toBe(200);
            const reader = tsRes.body?.getReader();
            expect(reader).toBeDefined();
            const firstChunk = await reader!.read();
            expect(firstChunk.done).toBe(false);
            expect(firstChunk.value?.byteLength ?? 0).toBeGreaterThan(0);
            controller.abort();
            await reader?.cancel().catch(() => undefined);
        } finally {
            await running.close();
        }
    });
});
