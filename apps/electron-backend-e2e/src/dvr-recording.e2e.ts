import { mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    channelItemByTitle,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    openSources,
    openWorkspaceSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    sourceRowByTitle,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';

const DVR_PORTAL_NAME = 'DVR Mock Portal';
const CHANNEL_ONE = 'DVR News';
const CHANNEL_TWO = 'DVR Sports';
const FUTURE_PROGRAM = 'DVR News Upcoming Show';

async function configureDvrSettings(
    page: Page,
    recordingsDir: string
): Promise<void> {
    await openSettings(page);
    await openSettingsSection(page, 'playback');

    await page.getByTestId('select-video-player').click();
    await page
        .getByRole('option', { name: 'Video.js player', exact: true })
        .click();

    const sharedControlsSwitch = page
        .getByTestId('web-player-shared-controls-toggle')
        .getByRole('switch');
    await sharedControlsSwitch.scrollIntoViewIfNeeded();
    await setSwitch(sharedControlsSwitch, true);

    const folderInput = page.locator('#recordingFolder');
    await folderInput.scrollIntoViewIfNeeded();
    await folderInput.fill(recordingsDir);

    const ffmpegInput = page.locator('#ffmpegPath');
    await ffmpegInput.scrollIntoViewIfNeeded();
    await expect(ffmpegInput).toBeVisible();

    const saveButton = page.getByTestId('save-settings');
    if (await saveButton.isVisible()) {
        await saveSettings(page);
    }
    await page.getByRole('button', { name: 'Back', exact: true }).click();
}

async function openDownloadsRecordings(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Open downloads' }).click();
    await page.waitForURL(/\/workspace\/downloads(?:\?.*)?$/);
    const recordingsFilter = page.getByTestId('downloads-filter-recording');
    await expect(recordingsFilter).toBeVisible({ timeout: 15_000 });
    await recordingsFilter.click();
}

async function expectVideoJsPlaying(page: Page): Promise<void> {
    await expect(page.locator('app-vjs-player')).toBeVisible({
        timeout: 20_000,
    });
    const video = page.locator('app-web-player-view video').first();
    await expect
        .poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime), {
            timeout: 30_000,
        })
        .toBeGreaterThan(0.2);
}

async function openXtreamLiveTv(page: Page): Promise<void> {
    await openWorkspaceSection(page, 'Live TV');
    await page
        .locator('app-workspace-context-panel .category-item')
        .first()
        .click();
    await expect(channelItemByTitle(page, CHANNEL_ONE).first()).toBeVisible({
        timeout: 20_000,
    });
}

test('@electron @xtream @dvr records live TV across channel switches, schedules EPG programmes, and guards window close', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(120_000);
    await resetMockServers(request, ['xtream']);
    const recordingsDir = join(dataDir, 'recordings');
    mkdirSync(recordingsDir, { recursive: true });

    const app = await launchElectronApp(dataDir, {
        args: ['--autoplay-policy=no-user-gesture-required'],
        omitEnvKeys: ['ELECTRON_RUN_AS_NODE'],
        env: {
            NO_PROXY: '127.0.0.1,localhost',
            no_proxy: '127.0.0.1,localhost',
        },
    });

    try {
        const page = app.mainWindow;
        await configureDvrSettings(page, recordingsDir);

        await addXtreamPortal(page, {
            name: DVR_PORTAL_NAME,
            serverUrl: xtreamMockServer,
            username: 'dvr',
            password: 'dvr',
        });
        await waitForXtreamWorkspaceReady(page);
        await openXtreamLiveTv(page);

        // 1. Play channel 1 with Video.js shared controls and start live DVR recording
        await channelItemByTitle(page, CHANNEL_ONE).first().click();
        await expectVideoJsPlaying(page);

        const playerView = page.locator('app-web-player-view');
        const recordButton = page.locator('.player-controls__record-button');
        await playerView.hover();
        await expect(recordButton).toBeVisible({ timeout: 10_000 });
        await recordButton.click();
        await expect(recordButton).toHaveClass(
            /player-controls__record-button--active/,
            { timeout: 15_000 }
        );

        // Wait until at least one segment/chunk has been written to disk
        await expect
            .poll(
                () =>
                    readdirSync(recordingsDir).some(
                        (file) =>
                            file.endsWith('.ts') &&
                            statSync(join(recordingsDir, file)).size > 0
                    ),
                { timeout: 20_000 }
            )
            .toBe(true);

        // 2. Switch to channel 2; channel 1 recording must continue in background
        await channelItemByTitle(page, CHANNEL_TWO).first().click();
        await expectVideoJsPlaying(page);
        await playerView.hover();
        await expect(recordButton).not.toHaveClass(
            /player-controls__record-button--active/
        );

        // Navigate to Downloads -> Recordings, verify active row, and stop it
        await openDownloadsRecordings(page);
        const activeSection = page.getByTestId('recordings-active-section');
        await expect(activeSection).toBeVisible({ timeout: 15_000 });
        await expect(activeSection).toContainText(CHANNEL_ONE);

        await activeSection
            .locator('[data-test-action="stop-recording"]')
            .first()
            .click();
        await expect(activeSection).toHaveCount(0, { timeout: 15_000 });

        const librarySection = page.getByTestId('recordings-library-section');
        await expect(librarySection).toBeVisible({ timeout: 15_000 });
        await expect(librarySection).toContainText(CHANNEL_ONE);

        const recordedFiles = readdirSync(recordingsDir).filter((file) =>
            file.endsWith('.ts')
        );
        expect(recordedFiles.length).toBeGreaterThanOrEqual(1);
        expect(statSync(join(recordingsDir, recordedFiles[0])).size).toBeGreaterThan(
            0
        );

        // 3. Return to Live TV, schedule future EPG programme, verify Scheduled section
        await openSources(page);
        await sourceRowByTitle(page, DVR_PORTAL_NAME).first().click();
        await page.waitForURL(/\/workspace\/xtreams\/.+/);
        await openXtreamLiveTv(page);
        await channelItemByTitle(page, CHANNEL_ONE).first().click();

        const futureBlock = page
            .locator('app-epg-timeline .epg-timeline__block.is-future')
            .filter({ hasText: FUTURE_PROGRAM })
            .first();
        await expect(futureBlock).toBeVisible({ timeout: 20_000 });
        await futureBlock.locator('.epg-timeline__info').click();

        const scheduleButton = page.locator('[data-testid="schedule-dvr"]');
        await expect(scheduleButton).toBeVisible({ timeout: 10_000 });
        await scheduleButton.click();
        await expect(scheduleButton).toHaveCount(0, { timeout: 10_000 });

        // Verify Downloads -> Recordings shows Scheduled recordings
        await openDownloadsRecordings(page);
        const scheduledSection = page.getByTestId(
            'recordings-scheduled-section'
        );
        await expect(scheduledSection).toBeVisible({ timeout: 15_000 });
        await expect(scheduledSection).toContainText(FUTURE_PROGRAM);

        // 4. Trigger window close: Keep Recording preserves app & scheduled job
        await app.electronApp.evaluate(({ BrowserWindow }) => {
            BrowserWindow.getAllWindows()[0]?.close();
        });
        const closeDialog = page.locator('mat-dialog-container').last();
        await expect(closeDialog).toContainText(
            'Active or scheduled recordings',
            { timeout: 10_000 }
        );
        await closeDialog
            .getByRole('button', { name: 'Keep Recording', exact: true })
            .click();
        await expect(closeDialog).toHaveCount(0, { timeout: 10_000 });
        await expect(scheduledSection).toContainText(FUTURE_PROGRAM);

        // Cancel scheduled recording cleanly before closing Electron
        await scheduledSection
            .locator('[data-test-action="cancel-schedule"]')
            .first()
            .click();
        await expect(scheduledSection).toHaveCount(0, { timeout: 15_000 });
    } finally {
        await closeElectronApp(app);
    }
});
