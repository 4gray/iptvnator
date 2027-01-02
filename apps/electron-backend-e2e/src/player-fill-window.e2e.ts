import { writeFileSync } from 'fs';
import { join } from 'path';
import { pathToFileURL } from 'url';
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
    test,
    workspaceRoot,
} from './electron-test-fixtures';

/**
 * "Fill window" in the desktop app: the window stays a normal window and its
 * own title bar buttons stay usable on top of the picture (#1525).
 */
test('@playback @electron @window fills the app window and keeps the window buttons usable', async ({
    dataDir,
}) => {
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await openSettings(page);
        await openSettingsSection(page, 'appearance');
        await page.getByTestId('LIGHT_THEME').click();
        await openSettingsSection(page, 'playback');
        await page.getByTestId('select-video-player').click();
        await page.getByTestId('html5').click();
        await saveSettings(page);
        await goToDashboard(page);
        const playlist = join(dataDir, 'fill.m3u');
        const clip = join(
            workspaceRoot,
            'apps/web-e2e/src/fixtures/playback/episode.webm'
        );
        writeFileSync(
            playlist,
            `#EXTM3U\n#EXTINF:-1,Fill fixture\n${pathToFileURL(clip).href}\n`
        );
        await importM3uPlaylistFromNativeDialog(app, playlist);
        await channelItemByTitle(page, 'Fill fixture').first().click();

        const view = page.locator('app-web-player-view');
        await expect(view.locator('video')).toBeVisible();
        await view.hover();
        await view.getByTestId('player-fill-window').click();

        await expect
            .poll(() =>
                view.evaluate((el) => {
                    const box = el.getBoundingClientRect();
                    return (
                        box.x === 0 &&
                        box.y === 0 &&
                        box.width === innerWidth &&
                        box.height === innerHeight
                    );
                })
            )
            .toBe(true);
        expect(
            await app.electronApp.evaluate(({ BrowserWindow }) =>
                BrowserWindow.getAllWindows()[0].isFullScreen()
            )
        ).toBe(false);

        if (process.platform !== 'darwin') {
            const close = page.getByTestId('window-close');
            await expect(close).toHaveCSS('color', 'rgb(255, 255, 255)');
            await expect
                .poll(() =>
                    close.evaluate((el) => {
                        const box = el.getBoundingClientRect();
                        return el.contains(
                            document.elementFromPoint(
                                box.x + box.width / 2,
                                box.y + box.height / 2
                            )
                        );
                    })
                )
                .toBe(true);
            // The player's own corner button sits below them.
            await view.hover();
            const info = await view
                .locator('.player-controls__corner')
                .boundingBox();
            const buttons = await close.boundingBox();
            expect(info?.y).toBeGreaterThanOrEqual(
                (buttons?.y ?? 0) + (buttons?.height ?? 0)
            );
        }

        await page.keyboard.press('Escape');
        await expect(view).not.toHaveClass(/web-player-view--fill-window/);

        const clickMenuItem = () =>
            app.electronApp.evaluate(({ Menu }) =>
                Menu.getApplicationMenu()
                    ?.getMenuItemById('app-fill-window')
                    ?.click()
            );
        await clickMenuItem();
        await expect(view).toHaveClass(/web-player-view--fill-window/);
        await clickMenuItem();
        await expect(view).not.toHaveClass(/web-player-view--fill-window/);
        await expect(view).toBeVisible();

        // F11 enlarges the filled window; leaving it brings the page back.
        // xvfb on Linux CI has no window manager to report fullscreen.
        if (!(process.platform === 'linux' && process.env['CI'])) {
            const isFullScreen = () =>
                app.electronApp.evaluate(({ BrowserWindow }) =>
                    BrowserWindow.getAllWindows()[0].isFullScreen()
                );
            await clickMenuItem();
            await page.keyboard.press('F11');
            await expect.poll(isFullScreen, { timeout: 10_000 }).toBe(true);
            // macOS keeps its native buttons instead of these.
            if (process.platform !== 'darwin') {
                await expect(page.locator('app-window-controls')).toHaveClass(
                    /is-hidden/
                );
            }
            await expect(view).toHaveClass(/web-player-view--fill-window/);
            await page.keyboard.press('F11');
            await expect.poll(isFullScreen, { timeout: 10_000 }).toBe(false);
            await expect(view).not.toHaveClass(/web-player-view--fill-window/);
        }
    } finally {
        await closeElectronApp(app);
    }
});
