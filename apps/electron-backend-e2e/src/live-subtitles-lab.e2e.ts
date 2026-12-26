import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    saveSettings,
    setSwitch,
    test,
} from './electron-test-fixtures';

// Synthetic stream, channel name and subtitle line only.
const ENGINE_URL = 'ws://127.0.0.1:8765';
const CHANNEL = 'Synthetic Speech Channel';
const LINE = 'A synthetic translated line';
const VOICE_SECONDS = 1.5;

const FILM = 'Synthetic Plain File';
const FIXTURES = join(__dirname, '../../xtream-mock-server/src/fixtures');

type Page = Awaited<ReturnType<typeof launchElectronApp>>['mainWindow'];

interface StandInEngine {
    start: Record<string, unknown> | null;
    samples: number;
    firstMediaTime: number | null;
}

/** A spoken line of the stand-in engine: a quiet tone, as the protocol sends it. */
function spokenLine(start: number, seconds: number): Buffer {
    const sampleRate = 22050;
    const samples = Math.round(seconds * sampleRate);
    const message = Buffer.alloc(24 + samples * 2);
    message.writeDoubleLE(start, 0);
    message.writeDoubleLE(start + seconds, 8);
    message.writeUInt32LE(sampleRate, 16);
    for (let index = 0; index < samples; index += 1) {
        const tone = Math.sin((2 * Math.PI * 220 * index) / sampleRate);
        message.writeInt16LE(Math.round(tone * 2000), 24 + index * 2);
    }
    return message;
}

/**
 * Answers on the engine's address: one cue for the first audio it gets, and
 * the line spoken when the app asked for the voice-over.
 */
async function routeStandInEngine(page: Page): Promise<StandInEngine> {
    const engine: StandInEngine = {
        start: null,
        samples: 0,
        firstMediaTime: null,
    };
    await page.routeWebSocket(ENGINE_URL, (socket) => {
        socket.send(
            JSON.stringify({
                type: 'hello',
                protocol: 1,
                engine: 'Stand-in engine',
                voice: true,
            })
        );
        socket.onMessage((message) => {
            if (typeof message === 'string') {
                engine.start = JSON.parse(message);
                socket.send(
                    JSON.stringify({
                        type: 'ready',
                        engine: 'Stand-in engine',
                        voice: engine.start?.['voice'] === true,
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
            if (engine.start?.['voice'] === true) {
                socket.send(spokenLine(engine.firstMediaTime, VOICE_SECONDS));
            }
        });
    });
    return engine;
}

/** One file on every path, with byte ranges. */
function serveFile(file: Buffer, contentType: string) {
    return createServer((req, res) => {
        const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
        const start = range ? Number(range[1]) : 0;
        const end = range?.[2] ? Number(range[2]) : file.length - 1;
        res.writeHead(range ? 206 : 200, {
            'Accept-Ranges': 'bytes',
            'Content-Length': end - start + 1,
            'Content-Type': contentType,
            ...(range
                ? { 'Content-Range': `bytes ${start}-${end}/${file.length}` }
                : {}),
        });
        res.end(file.subarray(start, end + 1));
    });
}

async function enableLab(page: Page): Promise<void> {
    await openSettings(page);
    await openSettingsSection(page, 'labs');
    await setSwitch(
        page.getByTestId('labs-liveSubtitles-toggle').getByRole('switch'),
        true
    );
}

async function playFromRawPlaylist(
    page: Page,
    name: string,
    url: string
): Promise<void> {
    await page.locator('[data-test-id="header-add-source"]').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: /Raw m3u text/ }).click();
    await dialog
        .locator('textarea')
        .fill(`#EXTM3U\n#EXTINF:-1,${name}\n${url}`);
    await dialog
        .getByRole('button', { name: 'Add source', exact: true })
        .click();
    await page.locator('[data-test-id="channel-item"]').first().click();
}

async function pickSubtitles(
    page: Page,
    name: string,
    player = 'app-vjs-player'
): Promise<void> {
    await page.locator(player).hover();
    await page.getByTestId('player-controls-settings-button').click();
    await page
        .getByTestId('player-settings-subtitles')
        .getByRole('radio', { name, exact: true })
        .click();
}

/**
 * The Live subtitles lab end to end with a stand-in engine: the app reads
 * the audio Video.js appends to its Media Source, sends it as 16 kHz PCM
 * over the engine protocol and shows the cue it gets back over the picture.
 */
test('Live subtitles lab sends the played audio to the engine and shows its cues', async ({
    dataDir,
}, testInfo) => {
    test.setTimeout(90000);
    const segment = readFileSync(join(FIXTURES, 'live.mpegts'));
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
    const { port } = server.address() as AddressInfo;
    const origin = `http://localhost:${port}`;

    const launched = await launchElectronApp(dataDir);
    const page = launched.mainWindow;
    try {
        const engine = await routeStandInEngine(page);
        await enableLab(page);
        await openSettingsSection(page, 'live-subtitles');
        await expect(
            page.getByTestId('live-subtitles-engine-status')
        ).toHaveAttribute('data-state', 'found');
        await expect(page.getByTestId('live-subtitles-engine-url')).toHaveValue(
            ENGINE_URL
        );
        await setSwitch(
            page.getByTestId('live-subtitles-voice').getByRole('switch'),
            true
        );
        await page.screenshot({
            animations: 'disabled',
            path: testInfo.outputPath('live-subtitles-settings.png'),
        });

        await playFromRawPlaylist(page, CHANNEL, `${origin}/speech.m3u8`);
        const video = page.locator('app-vjs-player video');
        await expect
            .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
            .toBeGreaterThan(0.2);

        // What the programme's sound does while the line is spoken.
        const heard = await video.evaluate((v: HTMLVideoElement) => {
            const volumes: number[] = [];
            v.addEventListener('volumechange', () => volumes.push(v.volume));
            Object.assign(window, { liveSubtitleVolumes: volumes });
            return { volume: v.volume };
        });
        await pickSubtitles(page, 'Live translation');
        await page.getByTestId('player-settings-close').click();

        const overlay = page.getByTestId('live-subtitles');
        await expect(overlay).toHaveText(LINE, { timeout: 20000 });
        expect(engine.start).toMatchObject({
            type: 'start',
            protocol: 1,
            sampleRate: 16000,
            sourceLanguage: 'auto',
            targetLanguage: 'en',
            voice: true,
        });
        // The voice-over lowers the programme under the line, gives it back
        // after the last word and never saves the lowered volume.
        const volumes = () =>
            page.evaluate(
                () =>
                    (window as unknown as { liveSubtitleVolumes: number[] })
                        .liveSubtitleVolumes
            );
        await expect
            .poll(async () => Math.min(heard.volume, ...(await volumes())))
            .toBeCloseTo(heard.volume * 0.18, 2);
        await expect
            .poll(async () => (await volumes()).at(-1), { timeout: 10000 })
            .toBeCloseTo(heard.volume, 2);
        const stored = await page.evaluate(() =>
            localStorage.getItem('volume')
        );
        expect(Number(stored ?? heard.volume)).toBeCloseTo(heard.volume, 2);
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

        await pickSubtitles(page, 'Off');
        await expect(overlay).toHaveCount(0);
    } finally {
        await closeElectronApp(launched);
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
});

/**
 * A film that plays as a plain file keeps no Media Source buffers, so the
 * app listens to the media element itself and shows the engine's line. The
 * packaged window may read the element's sound as it is; a window served
 * over HTTP has to load the file again with CORS first, which the unit
 * specs of the session and the track cover.
 */
test('Live subtitles lab hears a film that plays as a plain file', async ({
    dataDir,
}) => {
    test.setTimeout(90000);
    const film = readFileSync(join(FIXTURES, 'live.mp4'));
    const server = serveFile(film, 'video/mp4');
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const { port } = server.address() as AddressInfo;

    const launched = await launchElectronApp(dataDir);
    const page = launched.mainWindow;
    try {
        const engine = await routeStandInEngine(page);
        await enableLab(page);
        await playFromRawPlaylist(
            page,
            FILM,
            `http://localhost:${port}/film.mp4`
        );
        const video = page.locator('app-vjs-player video');
        await expect
            .poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState))
            .toBeGreaterThanOrEqual(2);
        // The clip is six seconds long: keep it going.
        await video.evaluate((v: HTMLVideoElement) => (v.loop = true));

        await pickSubtitles(page, 'Live translation');
        await page.getByTestId('player-settings-close').click();

        const overlay = page.getByTestId('live-subtitles');
        await expect(overlay).toHaveText(LINE, { timeout: 30000 });
        await expect.poll(() => engine.samples).toBeGreaterThan(16000);
    } finally {
        await closeElectronApp(launched);
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
});

/**
 * Embedded MPV with the frame-copy engine: the helper reads the sound ahead
 * from mpv's own cache, and the line is drawn over the canvas. Needs a built
 * native helper; skipped where the runtime has none.
 */
test('@playback @embedded-mpv Live subtitles lab hears Embedded MPV ahead of the picture', async ({
    dataDir,
}, testInfo) => {
    test.setTimeout(90000);
    // 12 s of synthetic picture and sound.
    const film = readFileSync(
        join(__dirname, '../../web-e2e/src/fixtures/audio-codecs/vp9-opus.mkv')
    );
    const server = serveFile(film, 'video/x-matroska');
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const { port } = server.address() as AddressInfo;

    const launched = await launchElectronApp(dataDir, {
        env: {
            IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT: '1',
            IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY: '1',
            IPTVNATOR_EMBEDDED_MPV_ALLOW_HOMEBREW: '1',
        },
    });
    const page = launched.mainWindow;
    const player = 'app-embedded-mpv-player';
    try {
        const support = await page.evaluate(() =>
            window.electron.getEmbeddedMpvSupport()
        );
        test.skip(
            !support.capabilities?.audioAhead,
            'This runtime cannot read the sound of Embedded MPV ahead'
        );
        const engine = await routeStandInEngine(page);
        await enableLab(page);
        await openSettingsSection(page, 'playback');
        await page.getByTestId('select-video-player').click();
        await page.getByTestId('embedded-mpv').click();
        await saveSettings(page);
        // A runner without a sound device cannot open an audio output, and
        // mpv then drops the audio track, which leaves nothing to read.
        await page.evaluate(() =>
            window.electron.updateSettings({
                embeddedMpvExtraOptions: 'ao=null',
            })
        );
        await playFromRawPlaylist(
            page,
            FILM,
            `http://127.0.0.1:${port}/film.mkv`
        );
        await expect(page.locator(`${player} canvas`)).toBeVisible();
        await expect(page.locator('.embedded-mpv-player__loader')).toHaveCount(
            0,
            { timeout: 20000 }
        );

        await pickSubtitles(page, 'Live translation', player);
        await page.getByTestId('player-settings-close').click();
        const overlay = page.getByTestId('live-subtitles');
        await expect(overlay).toHaveText(LINE, { timeout: 20000 });
        // More than was played by then: it came from the cache.
        expect(engine.samples).toBeGreaterThan(16000 * 6);
        await page.screenshot({
            animations: 'disabled',
            path: testInfo.outputPath('live-subtitles-embedded-mpv.png'),
        });

        await pickSubtitles(page, 'Off', player);
        await expect(overlay).toHaveCount(0);
    } finally {
        await closeElectronApp(launched);
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
});
