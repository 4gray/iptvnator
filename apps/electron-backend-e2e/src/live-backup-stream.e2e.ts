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

        const backToOwn = page.waitForRequest(
            (sent) => /127\.0\.0\.1.*\/live\//.test(sent.url()),
            { timeout: 30_000 }
        );
        await chip.click();
        await page.getByTestId('live-source-main').click();
        await backToOwn;
        await expect(chip).toHaveText(/2/);
    } finally {
        await closeElectronApp(app);
    }
});
