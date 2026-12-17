import {
    addStalkerPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    stalkerMockServer,
    test,
    waitForStalkerCatalog,
} from './electron-test-fixtures';
import { installEmbeddedMpvSessionCapture } from './embedded-mpv-frame-copy-packaged-fixtures';

/**
 * The reseller panel's streamer answers 401 to the QtEmbedded MAG
 * User-Agent. Embedded MPV opens the stream itself, outside the Electron
 * header listener that retries the built-in player, so the main process must
 * pick the short MAG UA before loading. Needs the native-view Embedded MPV
 * runtime; skips where it is missing.
 */
test('@playback @stalker @electron @embedded-mpv plays a reseller stream that refuses the QtEmbedded UA', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['stalker']);

    const app = await launchElectronApp(dataDir, {
        env: {
            IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT: '1',
            IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY: '0',
            IPTVNATOR_EMBEDDED_MPV_ALLOW_HOMEBREW: '1',
        },
    });
    try {
        const support = await app.mainWindow.evaluate(() =>
            window.electron.getEmbeddedMpvSupport()
        );
        test.skip(
            !support.supported || support.engine !== 'native',
            `Native-view Embedded MPV unavailable: ${JSON.stringify(support)}`
        );
        await openSettings(app.mainWindow);
        await openSettingsSection(app.mainWindow, 'playback');
        await app.mainWindow.getByTestId('select-video-player').click();
        await app.mainWindow.getByTestId('embedded-mpv').click();
        await saveSettings(app.mainWindow);
        await goToDashboard(app.mainWindow);

        // This MAC selects the mock's `reseller-panel` scenario.
        await addStalkerPortal(app.mainWindow, {
            macAddress: '00:1A:79:00:00:0C',
            portalUrl: `${stalkerMockServer}/c/`,
        });
        await waitForStalkerCatalog(app.mainWindow);
        await installEmbeddedMpvSessionCapture(app);

        await app.mainWindow.getByRole('link', { name: /live|itv/i }).click();
        await app.mainWindow.waitForURL(/stalker.*itv/);
        const categories = app.mainWindow.locator('.category-item');
        await expect(categories.first()).toBeVisible({ timeout: 10_000 });
        await categories.first().click();
        const channels = app.mainWindow.locator(
            '[data-test-id="channel-item"]'
        );
        await expect(channels.first()).toBeVisible({ timeout: 20_000 });
        await channels.first().click();

        // A position past the start proves MPV got the stream, not a 401.
        await expect
            .poll(
                () =>
                    app.mainWindow.evaluate(() =>
                        (window.__packagedEmbeddedMpvSessions ?? []).some(
                            (session) =>
                                session.status === 'playing' &&
                                session.positionSeconds > 0.5
                        )
                    ),
                { timeout: 45_000 }
            )
            .toBe(true);
    } finally {
        await closeElectronApp(app);
    }
});
