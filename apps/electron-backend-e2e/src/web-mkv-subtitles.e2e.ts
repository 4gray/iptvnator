import type { Locator } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { createSparseVodPortal } from './support/sparse-vod-portal';

for (const engine of ['videojs', 'html5'] as const) {
    test(
        '@electron @xtream @playback ' +
            engine +
            ' plays embedded SubRip tracks from an MKV movie',
        async ({ dataDir, request }) => {
            await resetMockServers(request, ['xtream']);
            const portal = await createSparseVodPortal('mkv');
            const app = await launchElectronApp(dataDir);
            const page = app.mainWindow;
            try {
                await openSettings(page);
                await openSettingsSection(page, 'playback');
                await page.getByTestId('select-video-player').click();
                await page.getByTestId(engine).click();
                await setSwitch(
                    page
                        .getByTestId('show-captions-toggle')
                        .getByRole('switch'),
                    engine === 'videojs'
                );
                await saveSettings(page);
                await goToDashboard(page);
                await addXtreamPortal(page, {
                    serverUrl: portal.origin,
                    username: 'minimal',
                    password: 'minimal',
                });
                await waitForXtreamWorkspaceReady(page);
                await page
                    .getByRole('link', { name: 'Movies', exact: true })
                    .click();
                await page.locator('app-grid-list mat-card').first().click();
                await page
                    .locator('[data-testid="vod-primary-action"]')
                    .click();
                const video = page
                    .locator('app-portal-inline-player video')
                    .first();
                await expect
                    .poll(
                        () =>
                            video.evaluate(
                                (v: HTMLVideoElement) => v.currentTime
                            ),
                        { timeout: 15000 }
                    )
                    .toBeGreaterThan(0.25);
                await video.evaluate((v: HTMLVideoElement) => v.pause());
                await page.locator('app-web-player-view').hover();
                await page
                    .getByTestId('player-controls-settings-button')
                    .click({ timeout: 8000 });
                const group = page.getByTestId('player-settings-subtitles');
                const off = group.getByRole('radio', {
                    name: 'Off',
                    exact: true,
                });
                const alternate = group.getByRole('radio', {
                    name: /Alternate cue/,
                });
                await expect(alternate).toBeVisible({ timeout: 8000 });
                await expect(
                    group.getByRole('radio', { name: /Default cue/ })
                ).toBeVisible();
                await expect(
                    engine === 'videojs'
                        ? group.getByRole('radio', { name: /Default cue/ })
                        : off
                ).toBeChecked();
                await alternate.click();
                await expect(alternate).toBeChecked();
                await video.evaluate((v: HTMLVideoElement) => v.play());
                const cue = () => readCue(engine, video);
                await page.getByTestId('player-settings-close').click();
                await expect
                    .poll(cue, { timeout: 7500 })
                    .toContain('Synthetic subtitle cue');
                await video.screenshot({
                    // Keep the focused controls from obscuring the text in the capture.
                    style: 'app-player-controls { visibility: hidden !important; }',
                    path: test.info().outputPath(`mkv-subtitles-${engine}.png`),
                });
                // This fixture has a 20-second cue in a 24-second movie.
                await video.evaluate((v: HTMLVideoElement) => {
                    v.currentTime = 21;
                });
                await expect.poll(cue).toBeFalsy();
                await video.evaluate((v: HTMLVideoElement) => {
                    v.currentTime = 3;
                });
                await expect.poll(cue).toContain('Synthetic subtitle cue');
                await page.locator('app-web-player-view').hover();
                await page
                    .getByTestId('player-controls-settings-button')
                    .click();
                await expect(alternate).toBeChecked();
                await off.click();
                await expect(off).toBeChecked();
                await expect.poll(cue).toBeFalsy();
            } finally {
                await closeElectronApp(app);
                await portal.close();
            }
        }
    );
}

function readCue(engine: 'videojs' | 'html5', video: Locator) {
    if (engine === 'videojs') {
        return video
            .page()
            .locator('.vjs-text-track-display')
            .first()
            .textContent();
    }
    return video.evaluate((v: HTMLVideoElement) => {
        const selected = Array.from(v.textTracks).find(
            (t) => t.mode === 'showing'
        );
        const cue = selected?.activeCues?.[0] as VTTCue | undefined;
        return cue?.text;
    });
}
