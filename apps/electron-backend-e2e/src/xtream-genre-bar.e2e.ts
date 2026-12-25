import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    restartElectronApp,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

const portalName = 'Synthetic Genres';

async function openSeries(page: Page): Promise<void> {
    await page.waitForURL(/\/workspace\/xtreams\/[^/]+\/vod/);
    await page.getByRole('link', { name: 'Series', exact: true }).click();
    await page.waitForURL(/\/workspace\/xtreams\/[^/]+\/series/);
    await expect(page.locator('[data-testid=\"genre-chip-all\"]')).toBeVisible({
        timeout: 20000,
    });
}

async function chipTexts(page: Page): Promise<string[]> {
    const texts = await page
        .locator('app-catalog-genre-bar [data-testid^="genre-chip-"]')
        .allTextContents();
    return texts.map((text) => text.replace(/\s+/g, ' ').trim());
}

test('the Xtream genre bar is built from the genres saved in the database', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180000);
    await resetMockServers(request, ['xtream']);
    let app = await launchElectronApp(dataDir);

    try {
        await addXtreamPortal(app.mainWindow, {
            name: portalName,
            username: 'marketing',
            password: 'marketing',
        });
        await waitForXtreamWorkspaceReady(app.mainWindow);
        await openSeries(app.mainWindow);
        const imported = await chipTexts(app.mainWindow);
        expect(imported.length).toBeGreaterThan(2);

        // After a restart the list comes from SQLite, not from the import.
        app = await restartElectronApp(app, dataDir);
        const page = app.mainWindow;
        await page.waitForURL(/\/workspace\/dashboard/);
        await page
            .locator(
                '[data-test-id="dashboard-recent-sources-rail-card"], app-source-row'
            )
            .filter({ hasText: portalName })
            .first()
            .click();
        await openSeries(page);
        await expect.poll(() => chipTexts(page)).toEqual(imported);

        const drama = page.locator('[data-testid=\"genre-chip-drama\"]');
        const count = (
            await drama.locator('.genre-chip__count').textContent()
        )?.trim();
        await drama.click();
        await expect(drama).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('.category-subtitle')).toContainText(
            new RegExp(`(^|\\D)${count} items?`)
        );
    } finally {
        await closeElectronApp(app);
    }
});
