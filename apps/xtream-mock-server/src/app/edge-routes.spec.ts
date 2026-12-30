import { EDGE_CHANNELS } from '@iptvnator/shared/marketing-fixtures';
import { createXtreamMockApp } from './server';
import {
    startLoopbackServer,
    type RunningTestServer,
} from './testing/http-server.fixture';

jest.mock('@faker-js/faker', () => ({ faker: {} }));

describe('diagnostic playlist and portal', () => {
    let server: RunningTestServer;

    beforeAll(async () => {
        server = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
    });
    afterAll(async () => server.close());

    async function action(query: string) {
        const response = await fetch(
            `${server.origin}/player_api.php?username=edge&password=edge&action=${query}`
        );
        expect(response.status).toBe(200);
        return response.json();
    }

    it('keeps Xtream, M3U and XMLTV in the same order with matching guide IDs', async () => {
        const playlist = await (
            await fetch(`${server.origin}/demo/edge.m3u8`)
        ).text();
        const lines = playlist.split('\n');
        expect(lines[0]).toBe(
            `#EXTM3U x-tvg-url="${server.origin}/demo/edge.xml"`
        );
        const live = await action('get_live_streams');
        expect(live).toHaveLength(16);
        for (const [index, channel] of EDGE_CHANNELS.entries()) {
            const info = lines[2 * index + 1];
            expect(info).toContain(`tvg-id="${channel.epgId}"`);
            expect(info).toContain(
                `group-title="${channel.group.name}",${channel.name}`
            );
            expect(lines[2 * index + 2]).toContain(
                `${server.origin}/demo/live/${channel.id}.`
            );
            expect(live[index]).toMatchObject({
                stream_id: channel.id,
                name: channel.name,
                epg_channel_id: channel.epgId,
                stream_icon: channel.logoPath
                    ? server.origin + channel.logoPath
                    : '',
            });
        }
        expect(lines[3]).toContain('tvg-logo=""');
        expect(lines[19]).not.toContain('tvg-logo=');
        const guide = await (
            await fetch(`${server.origin}/demo/edge.xml`)
        ).text();
        expect(
            [...guide.matchAll(/<channel id="([^"]+)"/g)].map(
                (match) => match[1]
            )
        ).toEqual(EDGE_CHANNELS.map((channel) => channel.epgId));
        expect(guide).toContain(
            `<icon src="${server.origin}/assets/edge/logo/53009.svg" />`
        );
        expect(guide).not.toContain('channel="edge-53010.fictional"');
        expect(guide).toMatch(
            /channel="edge-53009\.fictional">\s*<title>[^<]+<\/title>\s*<\/programme>/
        );
        expect(guide).toContain('channel="edge-53011.fictional"');
    });

    it('advertises direct DASH and Matroska sources without overriding the HLS fallback cases', async () => {
        const live = await action('get_live_streams');
        const proxy = await fetch(
            `${server.origin}/xtream?username=edge&password=edge&action=get_live_streams&category_id=5403`
        );
        const { payload } = await proxy.json();
        const dash = `${server.origin}/demo/live/53008.mpd`;
        const mkv = `${server.origin}/demo/live/53009.mkv`;
        expect(
            live.filter((row: { direct_source: string }) => row.direct_source)
        ).toEqual([
            expect.objectContaining({ stream_id: 53008, direct_source: dash }),
            expect.objectContaining({ stream_id: 53009, direct_source: mkv }),
        ]);
        expect(payload).toEqual(live.slice(8, 12));
        for (const [url, type] of [
            [dash, 'application/dash+xml'],
            [mkv, 'video/x-matroska'],
        ]) {
            const response = await fetch(url, { method: 'HEAD' });
            expect(response.status).toBe(200);
            expect(response.headers.get('content-type')).toContain(type);
        }
    });

    it('returns real HTTP and decoder faults, including when requested through the proxy', async () => {
        const proxy = await fetch(
            `${server.origin}/xtream?username=edge&password=edge&action=get_live_streams&category_id=5401`
        );
        const { payload } = await proxy.json();
        expect(payload).toHaveLength(4);
        const missing = await fetch(payload[2].stream_icon);
        const corrupt = await fetch(payload[3].stream_icon);
        expect(missing.status).toBe(404);
        expect(corrupt.status).toBe(200);
        expect(corrupt.headers.get('content-type')).toContain('image/svg+xml');
        expect(await corrupt.text()).not.toContain('</svg>');
    });

    it('preserves empty and partial guides on successive requests and returns no invented movie details', async () => {
        for (const type of ['get_simple_data_table', 'get_short_epg']) {
            expect(await action(`${type}&stream_id=53010`)).toEqual({
                epg_listings: [],
            });
            const future = await action(`${type}&stream_id=53011`);
            expect(
                Number(future.epg_listings[0].start_timestamp)
            ).toBeGreaterThan(Date.now() / 1000);
        }
        const sparse = await action('get_short_epg&stream_id=53009');
        expect(sparse.epg_listings[0].description).toBe('');
        expect(await action('get_vod_streams')).toEqual([
            expect.objectContaining({
                stream_id: 63000,
                stream_icon: '',
                container_extension: 'mp4',
            }),
        ]);
        expect(await action('get_vod_info&vod_id=63000')).toEqual({ info: [] });
    });
});
