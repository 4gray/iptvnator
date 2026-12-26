import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    restartElectronApp,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

const portalName = 'Synthetic Movie Genres';
/** Drama and War, by TMDB's genre ids. */
const GENRES = [{ id: 18 }, { id: 10752 }];

/** The genre bar marks its parts with `data-testid`. */
const bar = (page: Page, id: string) =>
    page.locator(`app-catalog-genre-bar [data-testid="${id}"]`);

/** Answers TMDB itself; even ids are dramas, odd ones war dramas. */
async function stubTmdb(page: Page): Promise<number[]> {
    const asked: number[] = [];
    await page.route('https://api.themoviedb.org/**', (route) => {
        const id = Number(
            /\/movie\/(\d+)$/.exec(new URL(route.request().url()).pathname)?.[1]
        );
        if (!id) return route.fulfill({ json: { results: [] } });
        asked.push(id);
        return route.fulfill({
            json: { id, genres: id % 2 ? GENRES : GENRES.slice(0, 1) },
        });
    });
    return asked;
}

async function enableLab(page: Page): Promise<void> {
    await openSettings(page);
    await openSettingsSection(page, 'tmdb');
    await setSwitch(page.getByTestId('tmdb-enabled').getByRole('switch'), true);
    await page.getByTestId('tmdb-api-key').fill('fictional-e2e-key');
    await saveSettings(page);
    await openSettingsSection(page, 'labs');
    const toggle = page
        .getByTestId('labs-movieGenres-toggle')
        .getByRole('switch');
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await setSwitch(toggle, true);
}

async function openPortal(page: Page): Promise<void> {
    await goToDashboard(page);
    await page
        .locator(
            '[data-test-id="dashboard-recent-sources-rail-card"], app-source-row'
        )
        .filter({ hasText: portalName })
        .first()
        .click();
    await page.waitForURL(/\/workspace\/xtreams\/[^/]+\/vod/);
}

/**
 * Settings → Labs → Movie genres: the movie list of an Xtream panel names no
 * genres, so the bar is filled from TMDB and kept in the database.
 */
test('@xtream @electron @tmdb the movie genres lab fills the genre bar from TMDB', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    let app = await launchElectronApp(dataDir);
    try {
        let page = app.mainWindow;
        let asked = await stubTmdb(page);
        await addXtreamPortal(page, {
            name: portalName,
            username: 'marketing',
            password: 'marketing',
        });
        await waitForXtreamWorkspaceReady(page);
        await page.waitForURL(/\/workspace\/xtreams\/[^/]+\/vod/);
        await expect(page.locator('app-catalog-genre-bar')).toHaveCount(0);

        await enableLab(page);
        await openPortal(page);
        await expect(bar(page, 'genre-lookup-stop')).toBeVisible();
        const war = bar(page, 'genre-chip-war');
        await expect(war).toBeVisible({ timeout: 30_000 });
        await expect(bar(page, 'genre-lookup')).toHaveCount(0, {
            timeout: 30_000,
        });
        expect(new Set(asked).size).toBe(asked.length);
        const count = Number(
            await war.locator('.genre-chip__count').textContent()
        );
        expect(count).toBeGreaterThan(0);
        await war.click();
        await expect(page.locator('.category-subtitle')).toContainText(
            new RegExp(`(^|\\D)${count} items?`)
        );

        // After a restart the genres come from the database.
        app = await restartElectronApp(app, dataDir);
        page = app.mainWindow;
        asked = await stubTmdb(page);
        await page.waitForURL(/\/workspace\/dashboard/);
        await openPortal(page);
        await expect(bar(page, 'genre-chip-war')).toHaveText(
            new RegExp(`${count}$`)
        );
        expect(asked).toEqual([]);
    } finally {
        await closeElectronApp(app);
    }
});
