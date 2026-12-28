import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

const credentials = { username: 'labels', password: 'labels' };

async function openMovies(page: Page, category: string) {
    await page.getByRole('link', { name: 'Movies', exact: true }).click();
    await clickCategoryByNameExact(page, category);
}

/**
 * Settings → Labs → Language and quality labels: the movie grid gets menus
 * for the languages and qualities its titles state, a film in several
 * languages is one card, and the cards lose the provider's tags.
 */
test('@labs @electron @xtream filters movies by the language in their titles', async ({
    dataDir,
    request,
}) => {
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);

    try {
        const page = app.mainWindow;
        await addXtreamPortal(page, { ...credentials, name: 'Labels Portal' });
        await waitForXtreamWorkspaceReady(page);
        await openMovies(page, 'Action & Mystery');
        const cards = page.locator('app-grid-list mat-card');
        const byId = (id: string) => page.locator(`[data-testid="${id}"]`);
        const choose = async (menu: 'language' | 'quality', key: string) => {
            await byId(`label-${menu}`).click();
            await byId(`label-${menu}-${key}`).click();
        };
        await expect(cards.first()).toBeVisible();
        const copies = await cards.count();
        await expect(byId('label-language')).toHaveCount(0);

        await openSettings(page);
        await openSettingsSection(page, 'labs');
        await setSwitch(
            page.getByTestId('labs-catalogLabels-toggle').getByRole('switch'),
            true
        );
        await openSettingsSection(page, 'appearance');
        await setSwitch(
            page.getByTestId('group-versions-toggle').getByRole('switch'),
            true
        );
        await saveSettings(page);
        await page.getByTestId('workspace-header-back').click();

        // The interface is English, so the English copy stands for the film.
        await expect(byId('label-language')).toBeVisible();
        const film = cards.filter({ hasText: 'Black Harbor' });
        await expect(film).toHaveCount(1);
        expect(await cards.count()).toBeLessThan(copies);
        await expect(film.locator('.title')).toHaveText('Black Harbor');
        await expect(film.getByTestId('grid-languages')).toContainText('EN');
        await expect(film.getByTestId('grid-languages')).toContainText('+2');

        await choose('quality', '4K');
        await expect(film).toHaveCount(1);
        // The film is there in 4K, but only in German.
        await choose('language', 'en');
        await expect(film).toHaveCount(0);
        await choose('quality', 'all');
        await expect(film).toHaveCount(1);
        await expect(byId('label-language')).toContainText('English');
        await expect(film).not.toContainText('4K');
        // Genres stand in the same row and narrow the chosen language.
        await byId('genre-chip-drama').click();
        await expect(film).toHaveCount(1);
        await expect(byId('label-language')).toContainText('English');
        await byId('genre-chip-all').click();
        await choose('language', 'all');
        await expect(byId('label-language')).toContainText('Language');
    } finally {
        await closeElectronApp(app);
    }
});
