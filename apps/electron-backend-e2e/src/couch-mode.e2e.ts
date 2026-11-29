import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    resetMockServers,
    restartElectronApp,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    addLiveFormatPortal,
    configureLiveFormat,
    expectLiveFormatPlaying,
    liveChannels,
} from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// The opt-in couch mode drives the desktop app with a remote's keys: arrows
// move the selection, Home swaps the list and the picture, Back leaves the
// picture, and Page Down changes channel from the list. It starts as soon
// as the setting is saved, and the mouse keeps working.
// ---------------------------------------------------------------------------

const launchOptions = { args: ['--autoplay-policy=no-user-gesture-required'] };

const couchModeActive = (page: Page) =>
    page.evaluate(() =>
        document.documentElement.classList.contains('couch-mode')
    );

/** The name of the channel row holding the keyboard focus, if any. */
const focusedChannel = (page: Page) =>
    page.evaluate(
        () =>
            document.activeElement
                ?.closest('[data-test-id="channel-item"]')
                ?.querySelector('.channel-name')
                ?.textContent?.trim() ?? null
    );

const playingChannel = (page: Page) =>
    page
        .locator(
            'app-live-stream-layout [data-test-id="channel-item"].active .channel-name'
        )
        .first();

async function enableCouchMode(page: Page): Promise<void> {
    await openSettings(page);
    await page.locator('[data-test-id="settings-section-general"]').click();
    await setSwitch(
        page.locator('[data-test-id="couch-mode-toggle"] [role="switch"]'),
        true
    );
    await saveSettings(page);
}

const pictureFocused = (page: Page) =>
    page.evaluate(
        () => !!document.activeElement?.hasAttribute('data-couch-picture')
    );

test('@electron @xtream @settings couch mode drives live TV with remote keys', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    let app = await launchElectronApp(dataDir, launchOptions);

    try {
        await configureLiveFormat(app.mainWindow, 'videojs', 'ts');
        await enableCouchMode(app.mainWindow);
        // Saving is enough: the arrows move the selection at once.
        await expect.poll(() => couchModeActive(app.mainWindow)).toBe(true);
        await app.mainWindow.keyboard.press('ArrowDown');
        await expect(app.mainWindow.locator('.tv-focus').first()).toBeVisible();

        app = await restartElectronApp(app, dataDir, launchOptions);
        const page = app.mainWindow;
        await expect.poll(() => couchModeActive(page)).toBe(true);
        expect(
            await page.evaluate(() => getComputedStyle(document.body).cursor)
        ).not.toBe('none');

        await addLiveFormatPortal(page);
        const first = liveChannels(page).first();
        await first.locator('button.channel-content').focus();
        const firstName = await focusedChannel(page);
        expect(firstName).not.toBeNull();

        // OK plays the selected channel.
        await page.keyboard.press('Enter');
        await expectLiveFormatPlaying(page, 'videojs');

        // The arrows move the selection and draw its ring.
        await first.locator('button.channel-content').focus();
        await page.keyboard.press('ArrowDown');
        await expect.poll(() => focusedChannel(page)).not.toBe(firstName);
        await expect(page.locator('.tv-focus').first()).toBeVisible();
        const selectedName = await focusedChannel(page);
        expect(selectedName).not.toBeNull();

        // Home goes to the picture, then back to the row left.
        await page.keyboard.press('Control+Home');
        await expect.poll(() => pictureFocused(page)).toBe(true);
        await page.waitForTimeout(700);
        await page.keyboard.press('Control+Home');
        await expect.poll(() => focusedChannel(page)).toBe(selectedName);

        // Back on the picture returns to the list instead of leaving the page.
        await page.waitForTimeout(700);
        await page.keyboard.press('Control+Home');
        await expect.poll(() => pictureFocused(page)).toBe(true);
        const url = page.url();
        await app.electronApp.evaluate(({ BrowserWindow }) => {
            BrowserWindow.getAllWindows()[0].emit(
                'app-command',
                {},
                'browser-backward'
            );
        });
        await expect.poll(() => focusedChannel(page)).toBe(selectedName);
        expect(page.url()).toBe(url);

        // Channel keys zap even while a list row holds the focus.
        const before = await playingChannel(page).textContent();
        await page.keyboard.press('PageDown');
        await expect(playingChannel(page)).not.toHaveText(before ?? '');
    } finally {
        await closeElectronApp(app);
    }
});

test('@electron @xtream couch mode selects Play when a film page opens', async ({
    dataDir,
    request,
}) => {
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir, launchOptions);

    try {
        const page = app.mainWindow;
        await enableCouchMode(page);
        await expect.poll(() => couchModeActive(page)).toBe(true);
        await page.getByRole('button', { name: 'Back', exact: true }).click();
        await addXtreamPortal(page);
        await waitForXtreamWorkspaceReady(page);
        const card = page.locator('.category-content-layout mat-card').first();
        await expect(card).toBeVisible({ timeout: 20_000 });

        // OK on a poster opens the page with Play already selected.
        await card.focus();
        await page.keyboard.press('Enter');
        const play = page.locator(
            'app-portal-detail-shell [data-testid="vod-primary-action"]'
        );
        await expect(play).toBeFocused({ timeout: 20_000 });

        // The arrows still leave it.
        await page.keyboard.press('ArrowRight');
        await expect(play).not.toBeFocused();
    } finally {
        await closeElectronApp(app);
    }
});
