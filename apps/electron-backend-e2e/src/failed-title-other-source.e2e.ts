import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openGlobalFavorites,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    fetchXtreamSeriesFixture,
    fetchXtreamVodFixture,
    getXtreamTitle,
} from './portal-mock-fixtures';
import { openAppUrl, startStoppablePortal } from './support/stoppable-portal';
import { applyTheme } from './theme-contrast';

async function openInOtherSource(page: Page, title: string): Promise<void> {
    const offer = page.getByTestId('title-other-sources');
    await expect(offer.getByRole('heading')).toHaveText(
        `${title} is also in your other sources`
    );
    await expect(offer.getByRole('button')).toHaveText(/Nova TV\s*Available/, {
        timeout: 30_000,
    });
    await offer.getByRole('button').click();
    await expect(
        page.locator('app-portal-detail-shell').getByRole('heading', {
            name: title,
            exact: true,
            level: 1,
        })
    ).toBeVisible();
    await expect(page.locator('body')).toContainText('Nova TV');
    await expect(offer).toBeHidden();
}

test('@xtream @electron a title whose source is down opens in another one', async ({
    dataDir,
    request,
}, testInfo) => {
    test.setTimeout(150_000);
    const credentials = { username: 'marketing', password: 'marketing' };
    const movies = await fetchXtreamVodFixture(request, credentials);
    const series = await fetchXtreamSeriesFixture(request, credentials);
    const movieTitle = getXtreamTitle(movies.items[0]);
    const seriesTitle = getXtreamTitle(series.items[0]);
    const oldPortal = await startStoppablePortal();
    let app = await launchElectronApp(dataDir);
    let page = app.mainWindow;
    try {
        await addXtreamPortal(page, {
            ...credentials,
            name: 'Old Portal',
            serverUrl: oldPortal.url,
        });
        await waitForXtreamWorkspaceReady(page);
        const workspace = /^(.*\/xtreams\/([^/]+))/.exec(page.url());
        if (!workspace) throw new Error('Old Portal has no workspace URL');
        await page.evaluate(
            async ([playlistId, title]) => {
                const rows = await window.electron.dbGetContent(
                    playlistId,
                    'movie'
                );
                const row = rows.find((item) => item.title === title);
                if (!row) throw new Error('Movie missing from the catalog');
                await window.electron.dbAddFavorite(row.id, playlistId);
            },
            [workspace[2], movieTitle]
        );
        await goToDashboard(page);
        await addXtreamPortal(page, { ...credentials, name: 'Nova TV' });
        await waitForXtreamWorkspaceReady(page);

        // A restart drops the check result that is less than a minute old.
        await closeElectronApp(app);
        await oldPortal.stop();
        app = await launchElectronApp(dataDir);
        page = app.mainWindow;

        // From Favorites, where the source's catalog is not in memory.
        await openGlobalFavorites(page);
        await expect(
            page.getByRole('radio', { name: 'All sources', exact: true })
        ).toBeChecked();
        await page.locator('app-content-card').first().click();
        const failure = page.getByRole('heading', {
            name: "Old Portal isn't answering",
        });
        await expect(failure).toBeVisible({ timeout: 30_000 });
        await expect(
            page.getByTestId('title-other-sources').getByRole('button')
        ).toHaveText(/Available/, { timeout: 30_000 });
        for (const theme of ['light', 'dark'] as const) {
            await applyTheme(page, theme);
            await page.screenshot({
                animations: 'disabled',
                path: testInfo.outputPath(`failed-title-${theme}.png`),
            });
        }
        await openInOtherSource(page, movieTitle);

        // A series page of the source itself.
        const item = series.items[0] as { series_id?: number | string };
        await openAppUrl(
            page,
            `${workspace[1]}/series/${series.categoryId}/${item.series_id}`
        );
        await expect(failure).toBeVisible({ timeout: 30_000 });
        await page.screenshot({
            animations: 'disabled',
            path: testInfo.outputPath('failed-series.png'),
        });
        await openInOtherSource(page, seriesTitle);
    } finally {
        await closeElectronApp(app);
        await oldPortal.stop().catch(() => undefined);
    }
});
