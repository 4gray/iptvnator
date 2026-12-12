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

        // Home goes from the list to the picture.
        await page.keyboard.press('Control+Home');
        await expect.poll(() => pictureFocused(page)).toBe(true);

        // Back on the picture returns to the list instead of leaving the page.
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
        await page.keyboard.press('PageUp');
        await expect(playingChannel(page)).not.toHaveText(before ?? '');

        // With the default offset of -1, number 0 is the first of the list.
        await page.keyboard.press('Digit0');
        await page.keyboard.press('Enter');
        await expect(playingChannel(page)).toContainText(firstName ?? '');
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

/** The area holding the focus, and whether it is fully inside the window. */
const focusedArea = (page: Page) =>
    page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return 'none';
        const area = el.hasAttribute('data-couch-picture')
            ? 'picture'
            : el.closest('.app-rail')
              ? 'menu'
              : el.closest('button.category-item')
                ? 'categories'
                : el.closest('#live-channels')
                  ? 'channels'
                  : el.closest('app-epg-list-view-row, .epg-timeline__block')
                    ? 'past'
                    : 'other';
        const box = el.getBoundingClientRect();
        const inside =
            box.width > 0 &&
            box.top >= -1 &&
            box.left >= -1 &&
            box.bottom <= window.innerHeight + 1 &&
            box.right <= window.innerWidth + 1;
        return inside ? area : `${area} (off screen)`;
    });

// Couch mode moves the focus between elements, not the pointer to positions,
// so a small window and a large scaled screen walk through the same areas.
for (const screen of [
    { width: 1280, height: 720, scale: 1 },
    { width: 2560, height: 1440, scale: 1.5 },
]) {
    test(`@electron @xtream couch mode Home loop at ${screen.width}x${screen.height}, scale ${screen.scale}`, async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir, {
            args: [
                ...launchOptions.args,
                `--force-device-scale-factor=${screen.scale}`,
            ],
        });

        try {
            const page = app.mainWindow;
            await app.electronApp.evaluate(
                ({ BrowserWindow }, [width, height]) => {
                    const window = BrowserWindow.getAllWindows()[0];
                    window.unmaximize();
                    window.setContentSize(width, height);
                },
                [screen.width, screen.height]
            );
            await expect
                .poll(() => page.evaluate(() => window.innerWidth))
                .toBe(screen.width);
            await configureLiveFormat(page, 'videojs', 'ts');
            await enableCouchMode(page);
            await expect.poll(() => couchModeActive(page)).toBe(true);
            await addLiveFormatPortal(page);
            const first = liveChannels(page).first();
            await first.locator('button.channel-content').focus();
            await page.keyboard.press('Enter');
            await expectLiveFormatPlaying(page, 'videojs');

            await first.locator('button.channel-content').focus();
            await page.keyboard.press('ArrowDown');
            await expect.poll(() => focusedArea(page)).toBe('channels');

            const areas: string[] = [];
            for (let press = 0; press < 5; press++) {
                await page.keyboard.press('Control+Home');
                await expect
                    .poll(() => focusedArea(page))
                    .not.toBe(areas.at(-1) ?? 'channels');
                areas.push(await focusedArea(page));
            }
            expect(areas).toEqual([
                'picture',
                'past',
                'menu',
                'categories',
                'channels',
            ]);
        } finally {
            await closeElectronApp(app);
        }
    });
}
