import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { expect, test } from './electron-test-fixtures';
import {
    launchUnautomatedElectronApp,
    waitUntilShown,
    type UnautomatedElectronApp,
} from './electron-unautomated-launch';

/**
 * The macOS native view draws on a display link that keeps ticking while the
 * window is hidden. The renderer reports `visibilitychange`, and the view
 * must stop drawing until it is shown again while playback keeps going.
 *
 * Launched without Playwright: its focus emulation pins every page it
 * attaches to as visible (see `electron-unautomated-launch.ts`).
 */

const WIDTH = 160;
const HEIGHT = 96;
const FPS = 60;
const SECONDS = 40;
/** The native trace prints one line per 120 rendered frames: 2 s at 60 fps. */
const TRACE_LINE =
    /\[embedded-mpv\]\[[^\]]+\]\[trace\] renderer=\S+ frames=(\d+)/g;

function syntheticClip(): Buffer {
    const header = `YUV4MPEG2 W${WIDTH} H${HEIGHT} F${FPS}:1 Ip A1:1 C420jpeg\n`;
    const luma = WIDTH * HEIGHT;
    const chroma = (WIDTH / 2) * (HEIGHT / 2);
    const chunks: Buffer[] = [Buffer.from(header)];
    for (let frame = 0; frame < FPS * SECONDS; frame++) {
        // A moving bar, so every frame differs from the one before.
        const y = Buffer.alloc(luma, 40);
        const bar = frame % WIDTH;
        for (let row = 0; row < HEIGHT; row++) y[row * WIDTH + bar] = 220;
        chunks.push(
            Buffer.from('FRAME\n'),
            y,
            Buffer.alloc(chroma, 128),
            Buffer.alloc(chroma, 128)
        );
    }
    return Buffer.concat(chunks);
}

async function serveClip(): Promise<{ server: Server; url: string }> {
    const bytes = syntheticClip();
    const server = createServer((request, response) => {
        const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
        const start = range ? Number(range[1]) : 0;
        const end = range?.[2] ? Number(range[2]) : bytes.length - 1;
        response.writeHead(range ? 206 : 200, {
            'Accept-Ranges': 'bytes',
            'Content-Length': end - start + 1,
            'Content-Type': 'video/x-yuv4mpeg',
            ...(range
                ? { 'Content-Range': `bytes ${start}-${end}/${bytes.length}` }
                : {}),
        });
        response.end(
            request.method === 'HEAD'
                ? undefined
                : bytes.subarray(start, end + 1)
        );
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') {
        throw new Error('Media server bind failed');
    }
    return { server, url: `http://127.0.0.1:${address.port}/moving-bar.y4m` };
}

/** Frames the native view has drawn, as of its latest trace line. */
function renderedFrames(app: UnautomatedElectronApp): number {
    const counts = [...app.stderr().matchAll(TRACE_LINE)].map((match) =>
        Number(match[1])
    );
    return counts.at(-1) ?? 0;
}

/** Paused frames the native view redrew because the window was shown. */
const showRedraws = (app: UnautomatedElectronApp) =>
    app.stderr().split('[trace] redraw-on-show').length - 1;

const latestPosition = (app: UnautomatedElectronApp) =>
    app.evaluateInPage<number>(
        'globalThis.__e2eNativeHiddenSession?.positionSeconds ?? 0'
    );

const visibility = (app: UnautomatedElectronApp) =>
    app.evaluateInPage<string>('document.visibilityState');

const setWindowState = (app: UnautomatedElectronApp, action: 'hide' | 'show') =>
    app.evaluateInMain(
        `electron.BrowserWindow.getAllWindows()[0].${action}();`
    );

test.describe('Embedded MPV native view', { tag: '@embedded-mpv' }, () => {
    test('@electron stops drawing while the window is hidden and keeps playing', async ({
        dataDir,
    }) => {
        test.skip(
            process.platform !== 'darwin',
            'Only the macOS native view draws on its own display link'
        );
        const media = await serveClip();
        try {
            const app = await launchUnautomatedElectronApp(dataDir, {
                env: {
                    IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT: '1',
                    IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY: '0',
                    IPTVNATOR_TRACE_EMBEDDED_MPV: '1',
                },
            });
            try {
                await waitUntilShown(app);
                const support = await app.evaluateInPage<{
                    supported: boolean;
                    engine?: string;
                }>('window.electron.getEmbeddedMpvSupport()');
                test.skip(
                    !support.supported || support.engine !== 'native',
                    `Native engine unavailable: ${JSON.stringify(support)}`
                );

                await app.evaluateInPage(`(async () => {
                window.electron.onEmbeddedMpvSessionUpdate((session) => {
                    globalThis.__e2eNativeHiddenSession = session;
                });
                await window.electron.updateSettings({
                    embeddedMpvExtraOptions: 'ao=null',
                });
                const session = await window.electron.createEmbeddedMpvSession(
                    { x: 0, y: 0, width: 320, height: 192 },
                    'Synthetic moving bar',
                    0
                );
                await window.electron.loadEmbeddedMpvPlayback(session.id, {
                    streamUrl: ${JSON.stringify(media.url)},
                    title: 'Synthetic moving bar',
                    isLive: false,
                });
            })()`);

                // Visible: the view draws every new frame.
                await expect
                    .poll(() => renderedFrames(app), { timeout: 20_000 })
                    .toBeGreaterThanOrEqual(240);

                await setWindowState(app, 'hide');
                await expect
                    .poll(() => visibility(app), { timeout: 10_000 })
                    .toBe('hidden');
                // Let a frame already in flight at the transition land.
                await new Promise((resolve) => setTimeout(resolve, 1_000));
                const framesWhenHidden = renderedFrames(app);
                const positionWhenHidden = await latestPosition(app);

                // Hidden for 6 s: three trace lines' worth of frames if it drew.
                await new Promise((resolve) => setTimeout(resolve, 6_000));
                expect(renderedFrames(app)).toBe(framesWhenHidden);
                expect(await latestPosition(app)).toBeGreaterThan(
                    positionWhenHidden + 4
                );

                await setWindowState(app, 'show');
                await expect
                    .poll(() => visibility(app), { timeout: 10_000 })
                    .toBe('visible');
                await expect
                    .poll(() => renderedFrames(app), { timeout: 10_000 })
                    .toBeGreaterThan(framesWhenHidden);

                // Paused while hidden: no new frame will come, so showing the
                // window must still draw the current one, without resuming.
                await setWindowState(app, 'hide');
                await expect
                    .poll(() => visibility(app), { timeout: 10_000 })
                    .toBe('hidden');
                await app.evaluateInPage(
                    'window.electron.setEmbeddedMpvPaused(globalThis.__e2eNativeHiddenSession.id, true)'
                );
                await new Promise((resolve) => setTimeout(resolve, 1_500));
                const redrawsBefore = showRedraws(app);
                const pausedPosition = await latestPosition(app);

                await setWindowState(app, 'show');
                await expect
                    .poll(() => visibility(app), { timeout: 10_000 })
                    .toBe('visible');
                await expect
                    .poll(() => showRedraws(app), { timeout: 10_000 })
                    .toBeGreaterThan(redrawsBefore);
                await new Promise((resolve) => setTimeout(resolve, 1_500));
                expect(await latestPosition(app)).toBeCloseTo(
                    pausedPosition,
                    1
                );
            } finally {
                await app.close();
            }
        } finally {
            media.server.close();
        }
    });
});
