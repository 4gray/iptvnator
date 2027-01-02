import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    openWorkspaceSection,
    resetMockServers,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';

// A fictional catalog with generated local artwork.
const ACCOUNT = { username: 'marketing', password: 'marketing' };
/** The same mock portal under its second local address: a second source. */
const SECOND_ADDRESS = xtreamMockServer.replace('localhost', '127.0.0.1');
const CHANNEL = 'Fieldside Sports';

/**
 * Settings → Labs → Backup stream: a live channel carried by two sources
 * gets a sources button under the player while the lab is on. Choosing the other source plays
 * its stream under the same channel; the main source brings the own one
 * back.
 */
test('@live-backup @electron the backup stream lab plays a live channel from another source', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await addXtreamPortal(page, { ...ACCOUNT, name: 'Backup One' });
        await waitForXtreamWorkspaceReady(page);
        await addXtreamPortal(page, {
            ...ACCOUNT,
            name: 'Backup Two',
            serverUrl: SECOND_ADDRESS,
        });
        await waitForXtreamWorkspaceReady(page);

        await openSettings(page);
        await openSettingsSection(page, 'labs');
        await setSwitch(
            page
                .getByTestId('labs-liveBackupStream-toggle')
                .getByRole('switch'),
            true
        );
        await page.goBack();

        await openWorkspaceSection(page, 'Live TV');
        await page.waitForURL(/\/workspace\/xtreams\/[^/]+\/live/);
        const chip = page.getByTestId('live-sources-chip');
        const ownStream = page.waitForRequest(
            (sent) => /127\.0\.0\.1.*\/live\//.test(sent.url()),
            { timeout: 30_000 }
        );
        await page.getByText(CHANNEL, { exact: true }).first().click();
        await ownStream;
        await expect(chip).toHaveText(/2/, { timeout: 30_000 });

        const copyStream = page.waitForRequest(
            (sent) => /localhost.*\/live\//.test(sent.url()),
            { timeout: 30_000 }
        );
        await chip.click();
        await expect(page.getByTestId('live-source-main')).toContainText(
            'Backup Two'
        );
        const copy = page.getByTestId('live-source-copy');
        await expect(copy).toHaveCount(1);
        await expect(copy).toContainText('Backup One');
        await copy.click();
        await copyStream;
        await expect(chip).toContainText('Backup One');
        // The copy really plays: its picture advances.
        const video = page.locator('video').first();
        await expect
            .poll(() => video.evaluate((el: HTMLVideoElement) => el.currentSrc))
            .not.toBe('');
        const before = await video.evaluate(
            (el: HTMLVideoElement) => el.currentTime
        );
        await expect
            .poll(
                () => video.evaluate((el: HTMLVideoElement) => el.currentTime),
                { timeout: 20_000 }
            )
            .toBeGreaterThan(before);
        // The channel under the player is still the one that was tuned.
        await expect(page.locator('app-live-epg-panel')).toContainText(CHANNEL);

        await chip.click();
        // Stream passport: both sources started once, and after half a
        // minute of playback the copy's row names the picture it delivered.
        await expect(
            page.getByTestId('live-source-main').locator('.live-source__starts')
        ).toBeVisible();
        await expect(copy.locator('.live-source__starts')).toBeVisible();
        await expect(copy.locator('.live-source__tag')).toHaveText(/^\d+p/, {
            timeout: 60_000,
        });
        const backToOwn = page.waitForRequest(
            (sent) => /127\.0\.0\.1.*\/live\//.test(sent.url()),
            { timeout: 30_000 }
        );
        await page.getByTestId('live-source-main').click();
        await backToOwn;
        await expect(chip).toHaveText(/2/);
    } finally {
        await closeElectronApp(app);
    }
});

/**
 * The channel's own source stops answering. The lab looks for a copy that
 * plays by itself; with that switched off in the panel, the error screen
 * offers the search as a button.
 */
test('@live-backup @electron the backup stream lab finds a working source for a failed channel', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(240_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await addXtreamPortal(page, { ...ACCOUNT, name: 'Backup One' });
        await waitForXtreamWorkspaceReady(page);
        await addXtreamPortal(page, {
            ...ACCOUNT,
            name: 'Backup Two',
            serverUrl: SECOND_ADDRESS,
        });
        await waitForXtreamWorkspaceReady(page);
        await openSettings(page);
        await openSettingsSection(page, 'labs');
        await setSwitch(
            page
                .getByTestId('labs-liveBackupStream-toggle')
                .getByRole('switch'),
            true
        );
        await page.goBack();
        // Backup Two's streams are gone; its catalog still loads.
        await page
            .context()
            .route(/127\.0\.0\.1:\d+\/live\//, (route) => route.abort());

        await openWorkspaceSection(page, 'Live TV');
        await page.waitForURL(/\/workspace\/xtreams\/[^/]+\/live/);
        const chip = page.getByTestId('live-sources-chip');
        await page.getByText(CHANNEL, { exact: true }).first().click();
        await expect(chip).toContainText('Backup One', { timeout: 90_000 });
        await expect(
            page.getByTestId('playback-diagnostic-banner')
        ).toHaveCount(0, { timeout: 30_000 });

        await chip.click();
        await expect(page.getByTestId('live-sources-panel')).toContainText(
            'Other sources for this channel'
        );
        await setSwitch(
            page.getByTestId('live-sources-auto').getByRole('switch'),
            false
        );
        await page.getByTestId('live-source-main').click();

        const find = page.getByTestId('playback-find-source');
        await expect(find).toBeVisible({ timeout: 90_000 });
        await expect(chip).toHaveText(/2/);
        await find.click();
        await expect(chip).toContainText('Backup One', { timeout: 90_000 });
        await expect(find).toHaveCount(0, { timeout: 30_000 });
    } finally {
        await closeElectronApp(app);
    }
});
