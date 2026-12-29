import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import {
    channelItemByTitle,
    closeElectronApp,
    expect,
    goToDashboard,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    saveSettings,
    stubNativePlaylistFileDialog,
    test,
    workspaceRoot,
    type LaunchedElectronApp,
} from './electron-test-fixtures';
import {
    createLocalMediaServer,
    installEmbeddedMpvSessionCapture,
} from './embedded-mpv-frame-copy-packaged-fixtures';

/**
 * A video without subtitle tracks still offers the native-view Subtitles
 * button: the user loads a file from disk, shifts its timing and turns it off.
 * Only the macOS native-view addon can load files; other runtimes skip.
 */
test('@playback @electron @embedded-mpv native-view loads a subtitle file for a video without tracks', async ({
    dataDir,
}) => {
    const media = await createLocalMediaServer({
        body: readFileSync(
            join(
                workspaceRoot,
                'apps/web-e2e/src/fixtures/playback/episode-chapters.webm'
            )
        ),
        resourcePath: '/no-subtitles.webm',
        contentType: 'video/webm',
    });
    let app: LaunchedElectronApp | undefined;
    try {
        const launched = await launchElectronApp(dataDir, {
            env: {
                IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT: '1',
                IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY: '0',
                IPTVNATOR_EMBEDDED_MPV_ALLOW_HOMEBREW: '1',
                IPTVNATOR_TRACE_EMBEDDED_MPV: '1',
            },
        });
        app = launched;
        let nativeTrace = '';
        launched.electronApp.process().stderr?.on('data', (chunk: Buffer) => {
            nativeTrace += chunk.toString();
        });
        /** The latest value mpv itself reported, not the one the UI asked for. */
        const mpvValue = (name: string) =>
            [
                ...nativeTrace.matchAll(
                    new RegExp(`\\[trace\\] property ${name}=(.*)`, 'g')
                ),
            ].at(-1)?.[1];
        const mpvNumber = (name: string) => Number(mpvValue(name));
        const page = launched.mainWindow;
        const support = await page.evaluate(() =>
            window.electron.getEmbeddedMpvSupport()
        );
        test.skip(
            !support.supported ||
                support.engine !== 'native' ||
                !support.capabilities?.externalSubtitles,
            'Native-view external subtitles unavailable on this runtime'
        );
        await openSettings(page);
        await openSettingsSection(page, 'playback');
        await page.getByTestId('select-video-player').click();
        await page.getByTestId('embedded-mpv').click();
        await saveSettings(page);
        await goToDashboard(page);

        const playlist = join(dataDir, 'no-subtitles.m3u');
        writeFileSync(
            playlist,
            `#EXTM3U\n#EXTINF:-1,Plain fixture\n${media.url}\n`
        );
        const subtitleFile = join(dataDir, 'señal de prueba.srt');
        writeFileSync(
            subtitleFile,
            '1\n00:00:00,000 --> 00:00:29,000\nMañana, ¿acción?\n'
        );
        await installEmbeddedMpvSessionCapture(launched);
        await importM3uPlaylistFromNativeDialog(launched, playlist);
        await channelItemByTitle(page, 'Plain fixture').first().click();

        const latest = () =>
            page.evaluate(() => {
                const session = window.__packagedEmbeddedMpvSessions?.at(-1);
                return {
                    status: session?.status,
                    tracks: session?.subtitleTracks.length,
                    selected: session?.selectedSubtitleTrackId,
                };
            });
        const stalled = page.locator('.embedded-mpv-player__stalled');
        await expect(async () => {
            if (await stalled.isVisible()) {
                await stalled.getByRole('button', { name: 'Retry' }).click();
            }
            expect(await latest()).toEqual({
                status: 'playing',
                tracks: 0,
                selected: null,
            });
        }).toPass({ timeout: 30000 });

        await stubNativePlaylistFileDialog(launched.electronApp, subtitleFile);
        const chip = (id: string) =>
            page.locator(`[data-embedded-mpv-chip="${id}"]`);
        await page.locator('app-embedded-mpv-player').hover();
        await page
            .locator('[data-embedded-mpv-menu-button="subtitle"]')
            .click();
        await expect(chip('delay-increase')).toHaveCount(0);
        await chip('load').click();
        await expect.poll(latest).toMatchObject({ tracks: 1, selected: 1 });
        await expect(chip('1')).toHaveAttribute('aria-checked', 'true');

        await chip('delay-increase').click();
        await expect(chip('delay-reset')).toContainText('+0.5 s');
        await expect.poll(() => mpvNumber('sub-delay')).toBeCloseTo(0.5);
        await chip('delay-reset').click();
        await expect(chip('delay-reset')).toContainText(': 0 s');
        await expect.poll(() => mpvNumber('sub-delay')).toBeCloseTo(0);

        await chip('style').click();
        await chip('size-increase').click();
        await expect(chip('size-reset')).toContainText('125%');
        await expect.poll(() => mpvNumber('sub-scale')).toBeCloseTo(1.25);
        // The controls cover the bottom of the picture while they are shown,
        // so mpv already draws the subtitles above them.
        await expect.poll(() => mpvNumber('sub-pos')).toBeLessThan(100);
        const aboveControls = mpvNumber('sub-pos');
        await chip('position-up').click();
        await expect(chip('position-reset')).toContainText('+5%');
        await expect
            .poll(() => mpvNumber('sub-pos'))
            .toBeCloseTo(aboveControls - 5);
        // White equals mpv's default, so step on to yellow.
        await chip('color').click();
        await chip('color').click();
        await expect.poll(() => mpvValue('sub-color')).toMatch(/ffe94f$/i);
        await page.screenshot({
            path: test.info().outputPath('subtitle-appearance.png'),
        });
        await page.getByTestId('embedded-mpv-dock-panel-back').click();

        await chip('off').click();
        await expect.poll(latest).toMatchObject({ tracks: 1, selected: null });
    } finally {
        try {
            if (app) {
                await closeElectronApp(app);
            }
        } finally {
            await media.close();
        }
    }
});
