import {
    channelItemByTitle,
    closeElectronApp,
    expect,
    goToDashboard,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    openSources,
    restartElectronApp,
    saveSettings,
    test,
    waitForM3uCatalog,
    writeTemporaryM3uFile,
} from './electron-test-fixtures';
import {
    getEmbeddedMpvSupport,
    installEmbeddedMpvSessionCapture,
} from './embedded-mpv-frame-copy-packaged-fixtures';
import { createGridMedia } from './multiview-grid-mpv-media';

for (const engine of ['native', 'frame-copy'] as const) {
    test(`@playback @electron @embedded-mpv ${engine} remembers video fit across channels and app restarts`, async ({
        dataDir,
    }) => {
        test.setTimeout(120_000);
        const frameCopy = engine === 'frame-copy';
        const options = {
            env: {
                IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT: '1',
                IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY: frameCopy ? '1' : '0',
                IPTVNATOR_EMBEDDED_MPV_ALLOW_HOMEBREW: '1',
            },
        };
        let app = await launchElectronApp(dataDir, options);
        let media: Awaited<ReturnType<typeof createGridMedia>> | undefined;
        try {
            const support = await getEmbeddedMpvSupport(app);
            test.skip(
                !support.supported ||
                    !support.capabilities?.videoFit ||
                    support.engine !== engine,
                `Requires ${engine} with video fit`
            );
            media = await createGridMedia();
            const playlist = writeTemporaryM3uFile(
                dataDir,
                'video-fit.m3u',
                media.urls.slice(0, 2).map((url, i) => ({
                    url,
                    name: `Test channel ${i + 1}`,
                    groupTitle: 'Test channels',
                }))
            );
            const page = app.mainWindow;
            await openSettings(page);
            await openSettingsSection(page, 'playback');
            await page.getByTestId('select-video-player').click();
            await page.getByTestId('embedded-mpv').click();
            await saveSettings(page);
            await goToDashboard(page);
            await importM3uPlaylistFromNativeDialog(app, playlist);

            async function play(
                channel: number,
                expected: 'Fit' | 'Stretch',
                select?: 'Fit' | 'Stretch'
            ) {
                const current = app.mainWindow;
                const title = `Test channel ${channel}`;
                await installEmbeddedMpvSessionCapture(app);
                await channelItemByTitle(current, title).first().click();
                await expect
                    .poll(() =>
                        current.evaluate(
                            (name) =>
                                window.__packagedEmbeddedMpvSessions?.some(
                                    (session) =>
                                        session.title === name &&
                                        session.status === 'playing'
                                ),
                            title
                        )
                    )
                    .toBe(true);
                await current.locator('app-embedded-mpv-player').hover();
                await current
                    .getByTestId(
                        frameCopy
                            ? 'player-controls-settings-button'
                            : 'player-controls-video-fit'
                    )
                    .click();
                const option = (name: string) =>
                    current.getByRole(frameCopy ? 'radio' : 'menuitemradio', {
                        name,
                        exact: true,
                    });
                await expect(option(expected)).toHaveAttribute(
                    'aria-checked',
                    'true'
                );
                if (select) await option(select).click();
                if (frameCopy)
                    await current.getByTestId('player-settings-close').click();
            }
            async function restart() {
                app = await restartElectronApp(app, dataDir, options);
                await openSources(app.mainWindow);
                await app.mainWindow
                    .locator('app-source-row .source-row__body')
                    .first()
                    .click();
                await waitForM3uCatalog(app.mainWindow);
            }

            await play(1, 'Fit', 'Stretch');
            await play(2, 'Stretch');
            await restart();
            await play(1, 'Stretch', 'Fit');
            await restart();
            await play(2, 'Fit');
        } finally {
            await closeElectronApp(app);
            await media?.close();
        }
    });
}
