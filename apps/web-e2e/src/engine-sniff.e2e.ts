import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { selectWebPlayer } from './xtream-series-playback.fixture';
import { openAddSourceForm } from './add-source-form';

/**
 * Streams whose URL names the wrong container (#1959, #2429), served by the
 * Xtream mock's `/engine-sniff/` routes. The first attempt uses the engine
 * the URL implies; the ones that fail must recover by reading the response,
 * and the ones that already play must still play on the first attempt.
 */
/** Mirrors `ENGINE_SNIFF_CHANNELS` in the Xtream mock's engine-sniff fixture. */
const ENGINE_SNIFF_CHANNELS = [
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
const mock = `http://localhost:${process.env['XTREAM_MOCK_PORT'] ?? '3211'}`;
const PLAYERS = {
    videojs: { label: 'Video.js player', element: 'app-vjs-player' },
    html5: { label: 'HTML5 video player', element: 'app-html-video-player' },
    artplayer: { label: 'ArtPlayer', element: 'app-art-player' },
} as const;
type Player = keyof typeof PLAYERS;

const CASES: ReadonlyArray<
    readonly [Player, (typeof ENGINE_SNIFF_CHANNELS)[number]]
> = [
    ...ENGINE_SNIFF_CHANNELS.map((channel) => ['videojs', channel] as const),
    ...ENGINE_SNIFF_CHANNELS.map((channel) => ['html5', channel] as const),
    ...ENGINE_SNIFF_CHANNELS.filter((channel) =>
        [
            'HLS without extension',
            'Dispatcharr output_format=mp4 (proxied)',
        ].includes(channel.name)
    ).map((channel) => ['artplayer', channel] as const),
];

test.use({
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
    serviceWorkers: 'block',
});
test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Chromium media engines'
);

for (const [player, channel] of CASES) {
    const recovers = channel.firstEngine !== channel.served;
    test(`@web engine sniff ${player}: ${channel.name} ${recovers ? 'recovers' : 'plays first time'}`, async ({
        page,
    }) => {
        test.setTimeout(90_000);
        await configureMockProviderBackend(page);
        const streamPath = new URL(`${mock}${channel.path}`).pathname;
        const streamRequests: string[] = [];
        page.on('request', (request) => {
            const url = new URL(request.url());
            if (url.origin === mock && url.pathname === streamPath)
                streamRequests.push(request.url());
        });
        if (player !== 'videojs')
            await selectWebPlayer(page, PLAYERS[player].label);
        await page.goto('/');
        await page.locator('[data-test-id="header-add-source"]').click();
        const dialog = page.getByRole('dialog');
        await openAddSourceForm(dialog, 'text');
        await dialog
            .locator('textarea')
            .fill(
                `#EXTM3U\n#EXTINF:-1,${channel.name}\n${mock}${channel.path}`
            );
        await dialog
            .getByRole('button', { name: 'Add source', exact: true })
            .click();
        await page.locator('[data-test-id="channel-item"]').first().click();

        await expect(page.locator(PLAYERS[player].element)).toBeVisible();
        const video = page.locator('app-web-player-view video').first();
        await expect
            .poll(
                () => video.evaluate((v: HTMLVideoElement) => v.currentTime),
                { timeout: 60_000 }
            )
            .toBeGreaterThan(0.5);
        await expect(
            page.locator('[data-test-id="playback-diagnostic-banner"]')
        ).toBeHidden();
        if (player === 'videojs') {
            // Shared controls own the UI: Video.js builds no control bar,
            // whose seek bar would otherwise poll every 30 ms.
            await expect(page.locator('.vjs-control-bar')).toHaveCount(0);
        }
        if (player === 'artplayer') {
            // Its loading icon animates through SMIL even while hidden.
            await expect(page.locator('.art-loading animate')).toHaveCount(0);
        }
        if (!recovers) {
            // A stream that plays today is never probed or restarted.
            expect(streamRequests).toHaveLength(1);
        }
    });
}
