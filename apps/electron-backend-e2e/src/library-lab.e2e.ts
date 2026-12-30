import type { Page } from '@playwright/test';
import {
    addStalkerPortal,
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    setSwitch,
    stalkerMockServer,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import {
    fetchStalkerCategoryFixture,
    getStalkerTitle,
} from './portal-mock-fixtures';

// A fictional catalog with generated local artwork.
const ACCOUNT = { username: 'marketing', password: 'marketing' };
/** The same mock portal under its second local address: a second source. */
const SECOND_ADDRESS = xtreamMockServer.replace('localhost', '127.0.0.1');

async function enableLibrary(page: Page, withStalker = false) {
    await openSettings(page);
    await openSettingsSection(page, 'labs');
    await setSwitch(
        page.getByTestId('labs-library-toggle').getByRole('switch'),
        true
    );
    if (withStalker) {
        await setSwitch(
            page.getByTestId('labs-stalkerCatalog-toggle').getByRole('switch'),
            true
        );
    }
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
        // The check asks both sources and shows what they answered.
        await page.getByTestId('library-copies-check').click();
        await expect(page.getByTestId('library-copies-checked')).toHaveText(
            'Available: 2 of 2'
        );
        await expect(copies.nth(0)).toContainText('Available');
        await page.screenshot({
            path: test.info().outputPath('library-copies-checked.png'),
        });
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

/**
 * A Stalker portal takes part once its local copy is finished: its titles are
 * found, and one opens inside the Library, with Back leading to the list.
 */
test('@library @stalker @electron the Library lab holds a copied Stalker portal', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream', 'stalker']);
    const { items, categoryId } = await fetchStalkerCategoryFixture(
        request,
        'vod'
    );
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await addXtreamPortal(page, { ...ACCOUNT, name: 'Library One' });
        await waitForXtreamWorkspaceReady(page);
        await addStalkerPortal(page, { name: 'Library Portal' });
        await page.waitForURL(/\/stalker\/[^/]+\/vod/);
        const playlistId = /\/stalker\/([^/]+)\//.exec(page.url())?.[1] ?? '';
        await enableLibrary(page, true);

        const library = page.getByTestId('library-page');
        const sources = library.getByTestId('library-sources');
        await page.getByTestId('labs-library-open').click();
        await expect(sources).toContainText('Sources: 1 of 1');

        // Portals send artwork as paths of their own host.
        const cover = `${stalkerMockServer}/library-cover.svg`;
        await page.route(cover, (route) =>
            route.fulfill({
                contentType: 'image/svg+xml',
                body: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="30"><rect width="20" height="30" fill="teal"/></svg>',
            })
        );

        // What a finished sync stores; the crawl itself is slow on purpose.
        await page.evaluate(
            ([id, rows]) =>
                window.electron.dbSaveStalkerCatalogPage(id, {
                    type: 'vod',
                    status: 'complete',
                    run: 1,
                    nextPage: 1,
                    total: rows.length,
                    items: rows,
                }),
            [
                playlistId,
                items.map((item) => ({
                    providerId: String(item.id),
                    title: getStalkerTitle(item),
                    categoryId,
                    added: null,
                    payload: {
                        ...item,
                        category_id: categoryId,
                        cover: undefined,
                        logo: undefined,
                        screenshot_uri: '/library-cover.svg',
                    },
                })),
            ] as const
        );
        await library.getByRole('button', { name: /Check sources/ }).click();
        await expect(sources).toContainText('Sources: 2 of 2');

        // Only the portal's titles are left once the other source is out.
        const cards = library.locator('app-grid-list mat-card');
        await sources.click();
        await page
            .getByRole('menuitemcheckbox', { name: 'Library One' })
            .click();
        await page.keyboard.press('Escape');
        await expect(cards).toHaveCount(
            new Set(items.map(getStalkerTitle)).size
        );
        const title = getStalkerTitle(items[1]);
        const searchBox = page.locator('#workspace-shell-search-input');
        await searchBox.fill(title);
        await expect(cards).toHaveCount(1);
        await page.screenshot({
            path: test.info().outputPath('library-stalker.png'),
        });
        await expect(
            cards.first().locator(`img[src="${cover}"]`)
        ).toBeVisible();
        await cards.first().click();

        await page.waitForURL(
            /\/workspace\/stalker\/[^/]+\/vod\/.*from=library/
        );
        await expect(
            page.getByRole('heading', { name: title, exact: true })
        ).toBeVisible();
        await expect(page.locator('app-workspace-context-panel')).toHaveCount(
            0
        );
        await expect(
            page.getByTestId('playlist-switcher-trigger')
        ).toContainText('All sources together');
        await expect(
            page.locator(`app-portal-detail-shell img[src="${cover}"]`).first()
        ).toBeVisible();
        await page.screenshot({
            animations: 'disabled',
            path: test.info().outputPath('library-stalker-detail.png'),
        });
        await page.getByTestId('workspace-header-back').click();
        await expect(library).toBeVisible();
        await expect(searchBox).toHaveValue(title);
        await expect(cards).toHaveCount(1);
    } finally {
        await closeElectronApp(app);
    }
});
