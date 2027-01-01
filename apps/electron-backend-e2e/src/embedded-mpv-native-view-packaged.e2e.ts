import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import {
    closeAndWaitForExit,
    createLocalMediaServer,
    getEmbeddedMpvSupport,
    getLatestSession,
    installEmbeddedMpvSessionCapture,
} from './embedded-mpv-frame-copy-packaged-fixtures';
import {
    closeElectronApp,
    expect,
    launchPackagedElectronApp,
    test,
    workspaceRoot,
    type LaunchedElectronApp,
} from './electron-test-fixtures';

const packagedExecutable =
    process.env['IPTVNATOR_E2E_PACKAGED_EXECUTABLE']?.trim();

// Proves that the libmpv, addon and signing of a packaged macOS app work
// together. CI runs it on both architectures; x64 has no other playback test.
test.describe('Packaged macOS embedded MPV native-view runtime', () => {
    test.skip(
        process.platform !== 'darwin' || !packagedExecutable,
        'Set IPTVNATOR_E2E_PACKAGED_EXECUTABLE to a packaged macOS executable.'
    );

    test('@electron @embedded-mpv plays H.264 with the packaged runtime', async ({
        dataDir,
    }, testInfo) => {
        const mpvLogPath = join(dataDir, 'mpv-native-view.log');
        const media = await createLocalMediaServer({
            body: readFileSync(
                join(
                    workspaceRoot,
                    'apps/xtream-mock-server/src/fixtures/live.mp4'
                )
            ),
            resourcePath: '/native-view.mp4',
            contentType: 'video/mp4',
        });
        let app: LaunchedElectronApp | undefined;
        let trace = '';
        const startedAt = Date.now();
        let secondBatchSeconds: number | undefined;

        try {
            const launched = await launchPackagedElectronApp(
                packagedExecutable as string,
                dataDir,
                {
                    env: {
                        IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY: '0',
                        IPTVNATOR_TRACE_EMBEDDED_MPV: '1',
                    },
                }
            );
            app = launched;
            const processHandle = launched.electronApp.process();
            processHandle.stderr?.on('data', (chunk: Buffer) => {
                trace += chunk.toString();
            });

            expect(await getEmbeddedMpvSupport(launched)).toMatchObject({
                engine: 'native',
                platform: 'darwin',
                supported: true,
            });

            await installEmbeddedMpvSessionCapture(launched);
            const sessionId = await launched.mainWindow.evaluate(
                async ({ logFile, streamUrl }) => {
                    // The clip lasts 6 s; looping keeps a slow runner from
                    // reaching its end before 120 frames are drawn.
                    await window.electron.updateSettings({
                        embeddedMpvExtraOptions: `ao=null\nloop-file=inf\nlog-file=${logFile}`,
                    });
                    const session =
                        await window.electron.createEmbeddedMpvSession(
                            { x: 0, y: 0, width: 320, height: 180 },
                            'Packaged native-view smoke',
                            0
                        );
                    await window.electron.loadEmbeddedMpvPlayback(session.id, {
                        streamUrl,
                        title: 'Synthetic H.264 clip',
                        isLive: false,
                    });
                    return session.id;
                },
                { logFile: mpvLogPath, streamUrl: media.url }
            );

            await expect
                .poll(() => getLatestSession(launched, sessionId), {
                    timeout: 30000,
                })
                .toMatchObject({
                    status: 'playing',
                    streamUrl: media.url,
                    stats: { videoCodec: 'h264' },
                });
            await expect
                .poll(
                    async () =>
                        (await getLatestSession(launched, sessionId))
                            ?.positionSeconds,
                    { timeout: 15000 }
                )
                .toBeGreaterThan(1);
            // The addon traces every 120th frame it draws: 4.8 s of the
            // 25 fps clip. A renderer that loses mpv's frame announcements
            // needs over 30 s for them, so time the second batch, which no
            // start-up cost falls into.
            await expect
                .poll(() => trace, { timeout: 60000 })
                .toMatch(/renderer=(gl|sw) frames=120 /);
            const firstBatchAt = Date.now();
            await expect
                .poll(() => trace, { timeout: 15000 })
                .toMatch(/renderer=(gl|sw) frames=240 /);
            secondBatchSeconds = (Date.now() - firstBatchAt) / 1000;

            await launched.mainWindow.evaluate(
                (id) => window.electron.disposeEmbeddedMpvSession(id),
                sessionId
            );
            await closeAndWaitForExit(launched);
            app = undefined;
            expect(processHandle.signalCode).toBeNull();
            expect(processHandle.exitCode).toBe(0);
        } finally {
            const mpvLog = existsSync(mpvLogPath)
                ? readFileSync(mpvLogPath, 'utf8')
                : '';
            // Informational: a runner without OpenGL or VideoToolbox plays
            // through the software fallbacks, which is a valid pass.
            const renderer =
                trace.match(/Using renderer backend: (\w+)/)?.[1] ?? 'unknown';
            const decoder =
                mpvLog.match(/Using hardware decoding \(([^)]+)\)/)?.[1] ??
                'software or unknown';
            const frames =
                trace.match(/renderer=\w+ frames=\d+ avgRenderMs=[\d.]+/g) ??
                [];
            console.log(
                `[native-view smoke] renderer=${renderer} hwdec=${decoder} ` +
                    `after ${Math.round((Date.now() - startedAt) / 1000)} s: ` +
                    (frames.at(-1) ?? 'no frame trace') +
                    `, frames 121-240 in ${secondBatchSeconds?.toFixed(1) ?? '?'} s`
            );
            // The uploaded attachments are the full record; these lines make
            // a slow or stalled runner readable in the job log itself.
            console.log(
                mpvLog
                    .split('\n')
                    .filter((line) =>
                        /\[(vd|vo|cplayer|ffmpeg)[^\]]*\]/.test(line)
                    )
                    .slice(-25)
                    .join('\n')
            );
            await testInfo.attach('embedded-mpv-trace', { body: trace });
            await testInfo.attach('mpv-log', { body: mpvLog });
            if (app) {
                await closeElectronApp(app);
            }
            await media.close();
        }
    });
});
