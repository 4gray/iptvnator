import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    openWorkspaceSection,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    getEmbeddedMpvSupport,
    installEmbeddedMpvSessionCapture,
} from './embedded-mpv-frame-copy-packaged-fixtures';
import { applyTheme, expectTextContrast } from './theme-contrast';
import { createSparseVodPortal } from './support/sparse-vod-portal';

for (const engine of ['frame-copy', 'native'] as const) {
    test(`@playback @electron @xtream @embedded-mpv ${engine} reports HTTP 404 for a movie on an active account and recovers on Retry`, async ({
        dataDir,
        request,
    }) => {
        test.skip(
            engine === 'native' && process.platform === 'linux',
            'Linux native-view uses the mpv CLI without libmpv log events.'
        );
        test.setTimeout(120_000);
        const app = await launchElectronApp(dataDir, {
            env: {
                IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT: '1',
                IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY:
                    engine === 'frame-copy' ? '1' : '0',
                IPTVNATOR_EMBEDDED_MPV_ALLOW_HOMEBREW: '1',
            },
        });
        let portal:
            Awaited<ReturnType<typeof createSparseVodPortal>> | undefined;
        try {
            const support = await getEmbeddedMpvSupport(app);
            test.skip(
                !support.supported || support.engine !== engine,
                `Embedded MPV ${engine} unavailable on this runtime (${support.engine}, ${support.frameCopyUnavailableReason})`
            );
            await resetMockServers(request, ['xtream']);
            let available = false;
            portal = await createSparseVodPortal('catalog', () => available);
            const page = app.mainWindow;
            await openSettings(page);
            await openSettingsSection(page, 'playback');
            await page.getByTestId('select-video-player').click();
            await page.getByTestId('embedded-mpv').click();
            await saveSettings(page);
            await goToDashboard(page);
            await addXtreamPortal(page, {
                name: 'Second catalog',
                username: 'minimal',
                password: 'minimal',
            });
            await waitForXtreamWorkspaceReady(page);
            await addXtreamPortal(page, {
                name: 'Movie retry fixture',
                serverUrl: portal.origin,
                username: 'minimal',
                password: 'minimal',
            });
            await waitForXtreamWorkspaceReady(page);

            // Opening the switcher requests an account check for its rows.
            const trigger = page.getByTestId('playlist-switcher-trigger');
            await trigger.click();
            const dot = trigger.locator('.source-tile__dot');
            await expect(dot).toHaveAttribute(
                'aria-label',
                /^Account active\./
            );
            await page
                .locator('.playlist-switcher-backdrop')
                .click({ position: { x: 5, y: 5 } });
            await expect(trigger).toHaveAttribute('aria-expanded', 'false');
            await openWorkspaceSection(page, 'Movies');
            await page.locator('app-grid-list mat-card').first().click();
            await installEmbeddedMpvSessionCapture(app);
            await page.locator('[data-testid="vod-primary-action"]').click();

            const alert = page.locator(
                '.embedded-mpv-player__stalled[role="alert"]'
            );
            // Local frame-copy can fail its initial canvas setup before
            // MPV reports a load result. Never retry a stream error here.
            if (engine === 'frame-copy') {
                await expect(alert).toBeVisible({ timeout: 15_000 });
                if (
                    await alert
                        .getByText(/video view failed to initialize/)
                        .isVisible()
                ) {
                    await alert.getByRole('button', { name: 'Retry' }).click();
                }
            }
            await expect(alert).toContainText('HTTP 404', { timeout: 15_000 });
            await expect(alert).toContainText(
                /The server couldn['’]t find this stream/
            );
            await expect(alert).not.toContainText(
                /Synthetic missing movie|\/movie\//
            );
            await expect(dot).toHaveAttribute('data-state', 'ok');
            await expect(trigger).toContainText('Playback failed');
            const otherSource = alert.getByRole('button', {
                name: 'Try another source',
            });
            await expect(otherSource).toBeVisible();
            const copies = page.locator('#detail-vod-sources');
            const badge = copies.locator('.copy__badge');
            await expect(badge).toContainText('Current');
            await page.mouse.move(0, 0);
            await expect(
                page
                    .locator('mat-snack-bar-container, .mat-mdc-tooltip')
                    .first()
            ).toBeHidden();
            for (const theme of ['light', 'dark'] as const) {
                await applyTheme(page, theme);
                await expectTextContrast(otherSource);
                await expectTextContrast(
                    trigger.locator('[data-playback="failed"]')
                );
                await page.screenshot({
                    path: test.info().outputPath(`http-error-${theme}.png`),
                    scale: 'css',
                    animations: 'disabled',
                });
            }
            expect(portal.mediaRequests.length).toBeGreaterThan(0);
            const attempts = portal.mediaRequests.length;
            // A narrow player wraps the transport controls. Both recovery
            // actions must remain clickable above them.
            await page.setViewportSize({ width: 820, height: 740 });
            await alert.getByRole('button', { name: 'Retry' }).click({
                trial: true,
            });
            await otherSource.click();
            await expect(copies).toBeFocused();
            await expect(copies).toBeInViewport();
            await expect(copies).toContainText('Second catalog');
            await expect(page.locator('app-vod-sources-menu')).toHaveCount(0);
            await expect(alert).toContainText('HTTP 404');
            expect(portal.mediaRequests).toHaveLength(attempts);

            // The same URL now serves the fixture clip. Loading alone must
            // not satisfy the retry check.
            await page.setViewportSize({ width: 1280, height: 720 });
            available = true;
            await alert.getByRole('button', { name: 'Retry' }).click();
            await expect
                .poll(
                    () =>
                        page.evaluate(() =>
                            window.__packagedEmbeddedMpvSessions?.some(
                                (session) =>
                                    session.status === 'playing' &&
                                    session.positionSeconds > 0
                            )
                        ),
                    { timeout: 30_000 }
                )
                .toBe(true);
            await expect(alert).toBeHidden();
            await expect(trigger).toContainText('Playback started');
            await expect(badge).toContainText('Playing');
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: test.info().outputPath('playback-started.png'),
                scale: 'css',
                animations: 'disabled',
            });
        } finally {
            await Promise.all([closeElectronApp(app), portal?.close()]);
        }
    });
}
