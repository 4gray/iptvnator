import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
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

async function enableLibrary(page: Page) {
    await openSettings(page);
    await openSettingsSection(page, 'labs');
    await setSwitch(
        page.getByTestId('labs-library-toggle').getByRole('switch'),
        true
    );
}

/**
 * Settings → Labs → Library: two sources with the same catalog show each
 * title once, a card says how many sources hold it, lists the copies and
 * opens the chosen one in its source. Taking a source out leaves single
 * copies.
 */
test('@library @electron the Library lab shows every source as one catalog', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await addXtreamPortal(page, { ...ACCOUNT, name: 'Library One' });
        await waitForXtreamWorkspaceReady(page);
        await addXtreamPortal(page, {
            ...ACCOUNT,
            name: 'Library Two',
            serverUrl: SECOND_ADDRESS,
        });
        await waitForXtreamWorkspaceReady(page);

        await enableLibrary(page);
        await page.getByTestId('labs-library-open').click();
        const library = page.getByTestId('library-page');
        await expect(library).toBeVisible();

        const cards = library.locator('app-grid-list mat-card');
        await expect(cards.first()).toBeVisible({ timeout: 30_000 });
        await expect(cards.first()).toContainText('2 sources');
        await expect(library.getByTestId('library-sources')).toContainText(
            'Sources: 2 of 2'
        );

        if (process.env['LIBRARY_SHOT']) {
            await page.waitForTimeout(1500);
            await page.screenshot({ path: process.env['LIBRARY_SHOT'] });
        }

        // Series are a second list of the same page.
        await library.getByRole('radio', { name: 'Series' }).click();
        await expect(cards.first()).toContainText('2 sources');
        await library.getByRole('radio', { name: 'Movies' }).click();

        // A title held twice lists its copies; one opens in its source.
        await expect(cards.first()).toContainText('2 sources');
        await cards.first().click();
        const copies = page.getByTestId('library-copy');
        await expect(copies).toHaveCount(2);
        await expect(copies.nth(0)).toContainText(/Library (One|Two)/);
        await copies.nth(0).click();
        await page.waitForURL(/\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/\d+/);

        // Without one of the sources every title has a single copy.
        await page.goBack();
        await expect(library).toBeVisible();
        await library.getByTestId('library-sources').click();
        await page
            .getByRole('menuitemcheckbox', { name: 'Library Two' })
            .click();
        await page.keyboard.press('Escape');
        await expect(library.getByTestId('library-sources')).toContainText(
            'Sources: 1 of 2'
        );
        await expect(cards.first()).toBeVisible();
        await expect(cards.first()).not.toContainText('2 sources');
    } finally {
        await closeElectronApp(app);
    }
});
