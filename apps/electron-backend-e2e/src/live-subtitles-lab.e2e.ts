import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    setSwitch,
    test,
} from './electron-test-fixtures';

// Synthetic stream, channel name and subtitle line only.
const ENGINE_URL = 'ws://127.0.0.1:8765';
const CHANNEL = 'Synthetic Speech Channel';
const LINE = 'A synthetic translated line';

/**
 * The Live subtitles lab end to end with a stand-in engine: the app reads
 * the audio Video.js appends to its Media Source, sends it as 16 kHz PCM
 * over the engine protocol and shows the cue it gets back over the picture.
 */
test('Live subtitles lab sends the played audio to the engine and shows its cues', async ({
    dataDir,
}, testInfo) => {
    test.setTimeout(90000);
    const segment = readFileSync(
        join(__dirname, '../../xtream-mock-server/src/fixtures/live.mpegts')
    );
    const server = createServer((req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        if (req.url?.includes('.m3u8')) {
            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
            res.end(
                '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:7\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:6.021,\nsegment.ts\n#EXT-X-ENDLIST\n'
            );
        } else {
            res.setHeader('Content-Type', 'video/mp2t');
            res.end(segment);
        }
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const address = server.address();
    if (!address || typeof address === 'string')
        throw new Error('Missing local fixture port');
    const origin = `http://localhost:${address.port}`;

    const engine = {
        start: null as Record<string, unknown> | null,
        samples: 0,
        firstMediaTime: null as number | null,
    };
    const launched = await launchElectronApp(dataDir);
    const page = launched.mainWindow;
    try {
        await page.routeWebSocket(ENGINE_URL, (socket) => {
            socket.send(
                JSON.stringify({
                    type: 'hello',
                    protocol: 1,
                    engine: 'Stand-in engine',
                })
            );
            socket.onMessage((message) => {
                if (typeof message === 'string') {
                    engine.start = JSON.parse(message);
                    socket.send(
                        JSON.stringify({
                            type: 'ready',
                            engine: 'Stand-in engine',
                        })
                    );
                    return;
                }
                engine.samples += (message.byteLength - 8) / 2;
                if (engine.firstMediaTime !== null) return;
                engine.firstMediaTime = message.readDoubleLE(0);
                socket.send(
                    JSON.stringify({
                        type: 'cue',
                        start: engine.firstMediaTime,
                        end: engine.firstMediaTime + 60,
                        text: LINE,
                        sourceText: 'Eine synthetische Zeile',
                        language: 'de',
                    })
                );
            });
        });

        await openSettings(page);
        await openSettingsSection(page, 'labs');
        await setSwitch(
            page.getByTestId('labs-liveSubtitles-toggle').getByRole('switch'),
            true
        );
        await openSettingsSection(page, 'live-subtitles');
        await expect(
            page.getByTestId('live-subtitles-engine-status')
        ).toHaveAttribute('data-state', 'found');
        await expect(page.getByTestId('live-subtitles-engine-url')).toHaveValue(
            ENGINE_URL
        );
        await page.screenshot({
            animations: 'disabled',
            path: testInfo.outputPath('live-subtitles-settings.png'),
        });

        await page.locator('[data-test-id="header-add-source"]').click();
        const dialog = page.getByRole('dialog');
        await dialog.getByRole('radio', { name: /Raw m3u text/ }).click();
        await dialog
            .locator('textarea')
            .fill(`#EXTM3U\n#EXTINF:-1,${CHANNEL}\n${origin}/speech.m3u8`);
        await dialog
            .getByRole('button', { name: 'Add source', exact: true })
            .click();
        await page.locator('[data-test-id="channel-item"]').first().click();
        const video = page.locator('app-vjs-player video');
        await expect
            .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
            .toBeGreaterThan(0.2);

        await page.locator('app-vjs-player').hover();
        await page.getByTestId('player-controls-settings-button').click();
        await page
            .getByTestId('player-settings-subtitles')
            .getByRole('radio', { name: 'Live translation', exact: true })
            .click();

        await page.getByTestId('player-settings-close').click();

        const overlay = page.getByTestId('live-subtitles');
        await expect(overlay).toHaveText(LINE, { timeout: 20000 });
        expect(engine.start).toMatchObject({
            type: 'start',
            protocol: 1,
            sampleRate: 16000,
            sourceLanguage: 'auto',
            targetLanguage: 'en',
        });
        // The whole 6 s clip was buffered before it was played.
        await expect.poll(() => engine.samples).toBeGreaterThan(16000 * 5);
        expect(engine.firstMediaTime).toBeLessThan(1);
        await page.screenshot({
            animations: 'disabled',
            path: testInfo.outputPath('live-subtitles-player.png'),
        });

        // The line clears the control bar while that is on screen.
        await page.locator('app-vjs-player').hover();
        const bar = page.locator('app-vjs-player .player-controls__bar');
        await expect(bar).toHaveClass(/player-controls__bar--visible/);
        await expect
            .poll(async () => {
                const line = await overlay.locator('span').boundingBox();
                const dock = await bar.boundingBox();
                return line && dock ? dock.y - (line.y + line.height) : -1;
            })
            .toBeGreaterThanOrEqual(0);
        await page.screenshot({
            animations: 'disabled',
            path: testInfo.outputPath('live-subtitles-player-controls.png'),
        });

        await page.locator('app-vjs-player').hover();
        await page.getByTestId('player-controls-settings-button').click();
        await page
            .getByTestId('player-settings-subtitles')
            .getByRole('radio', { name: 'Off', exact: true })
            .click();
        await expect(overlay).toHaveCount(0);
    } finally {
        await closeElectronApp(launched);
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
});
