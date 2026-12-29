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

        // The switcher names the Library, not the source opened last.
        const switcher = page.getByTestId('playlist-switcher-trigger');
        await expect(switcher).toContainText('Library');
        await expect(switcher).toContainText('All sources together');

        // The header's search box searches the titles of every source.
        const searchBox = page.locator('#workspace-shell-search-input');
        const allCards = await cards.count();
        const wanted = (
            await cards.nth(3).locator('.title').first().innerText()
        ).trim();
        await searchBox.fill(wanted);
        await expect(cards.first()).toContainText(wanted);
        await expect.poll(async () => cards.count()).toBeLessThan(allCards);
        await expect(library.getByTestId('library-kind')).toContainText(
            /Movies\s*\d+\s*Series\s*\d+/
        );
        // Back from a title found by a search leads to the same results.
        await cards.first().click();
        await page.getByTestId('library-copy').first().click();
        await page.waitForURL(/\/vod\/[^/]+\/\d+/);
        await expect(switcher).toContainText('All sources together');
        await page.getByTestId('workspace-header-back').click();
        await expect(searchBox).toHaveValue(wanted);
        await expect(cards.first()).toContainText(wanted);
        await searchBox.fill('');
        // Opening a title does not split its card in two.
        await expect.poll(async () => cards.count()).toBe(allCards);

        // Back finds the place in the list again.
        const grid = library.locator('app-grid-list');
        const place = await grid.evaluate((list) => {
            list.scrollTop = 260;
            return list.scrollTop;
        });
        expect(place).toBeGreaterThan(0);
        await cards.last().click();
        await page.getByTestId('library-copy').first().click();
        await page.waitForURL(/\/vod\/[^/]+\/\d+/);
        await page.getByTestId('workspace-header-back').click();
        await expect
            .poll(async () => grid.evaluate((list) => list.scrollTop))
            .toBeGreaterThanOrEqual(place);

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
        expect(
            await page
                .locator('app-dialog-shell mat-dialog-content')
                .evaluate((body) => body.scrollWidth - body.clientWidth)
        ).toBe(0);
        await copies.nth(0).click();
        await page.waitForURL(/\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/\d+/);

        // The title stays in the Library: no categories of the source beside
        // it, and Back leads to the Library.
        await expect(page.locator('app-portal-detail-shell')).toBeVisible();
        await expect(page.locator('app-workspace-context-panel')).toHaveCount(
            0
        );
        await expect(
            page.locator(
                'app-workspace-shell-rail a[href$="/workspace/library"]'
            )
        ).toHaveAttribute('aria-current', 'page');

        // Without one of the sources every title has a single copy.
        await page.getByTestId('workspace-header-back').click();
        await expect(library).toBeVisible();
        await library.getByTestId('library-sources').click();
        // One button switches the whole list; the menu stays open.
        const all = page.getByTestId('library-sources-all');
        await all.click();
        await expect(library.getByTestId('library-sources')).toContainText(
            'Sources: 0 of 2'
        );
        await expect(all).toHaveText('Select all');
        await all.click();
        await expect(all).toHaveText('Deselect all');
        await page
            .getByRole('menuitemcheckbox', { name: 'Library Two' })
            .click();
        await page.keyboard.press('Escape');
        await expect(library.getByTestId('library-sources')).toContainText(
            'Sources: 1 of 2'
        );
        await expect(cards.first()).toBeVisible();
        await expect(cards.first()).not.toContainText('2 sources');

        // A source chosen in the switcher opens in place of the Library.
        await switcher.click();
        await expect(
            page.getByTestId('playlist-switcher-library')
        ).toHaveAttribute('aria-current', 'true');
        await page
            .locator('app-playlist-switcher-panel app-source-row')
            .filter({ hasText: 'Library One' })
            .first()
            .click();
        await page.waitForURL(/\/workspace\/xtreams\//);
        await expect(switcher).toContainText('Library One');
    } finally {
        await closeElectronApp(app);
    }
});
