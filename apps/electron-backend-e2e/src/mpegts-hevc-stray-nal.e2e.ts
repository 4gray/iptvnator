import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import {
    channelItemByTitle,
    closeElectronApp,
    expect,
    goToDashboard,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    test,
} from './electron-test-fixtures';

// Synthetic 320x180 HEVC MPEG-TS with a stray two-byte `09 30` NAL unit
// (nuh_temporal_id_plus1 = 0, invalid in HEVC) after every access unit, as
// some restreamers emit. Chromium's HEVC decoder fails the whole stream on it.
const transportStream = readFileSync(
    join(__dirname, 'fixtures/hevc-junk-nal.mpegts')
);

test('@playback @electron HEVC MPEG-TS with stray invalid NAL units plays', async ({
    dataDir,
}) => {
    const server = createServer((request, response) => {
        if (request.url !== '/hevc.ts') {
            response.writeHead(404).end();
            return;
        }
        response.writeHead(200, {
            'Access-Control-Allow-Origin': '*',
            'Content-Type': 'video/mp2t',
        });
        response.end(transportStream);
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const address = server.address();
    if (!address || typeof address === 'string') {
        throw new Error('HEVC fixture server has no TCP address');
    }
    const playlistPath = join(dataDir, 'hevc-stray-nal.m3u');
    writeFileSync(
        playlistPath,
        [
            '#EXTM3U',
            '#EXTINF:-1,Synthetic HEVC',
            `http://127.0.0.1:${address.port}/hevc.ts`,
        ].join('\n')
    );

    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        const hevcSupported = await page.evaluate(() =>
            MediaSource.isTypeSupported('video/mp4; codecs="hvc1.1.6.L60.B0"')
        );
        test.skip(!hevcSupported, 'This Chromium build has no HEVC decoder');

        // The fresh profile defaults to Video.js, whose MPEG-TS session runs
        // the shipped mpegts.js bundle.
        await goToDashboard(page);
        await importM3uPlaylistFromNativeDialog(app, playlistPath);
        await page.waitForURL(/\/workspace\/playlists\/.+/);
        await channelItemByTitle(page, 'Synthetic HEVC').first().click();

        const video = page.locator('app-web-player-view video');
        await expect
            .poll(() =>
                video.evaluate(
                    (element: HTMLVideoElement) => element.currentTime
                )
            )
            .toBeGreaterThan(0.5);
        await expect(
            page.getByTestId('playback-diagnostic-banner')
        ).toBeHidden();
    } finally {
        await closeElectronApp(app);
        server.close();
    }
});
