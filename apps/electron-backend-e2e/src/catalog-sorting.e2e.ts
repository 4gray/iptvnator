import { Page } from '@playwright/test';
import {
    addStalkerPortal,
    addXtreamPortal,
    clickCategoryByNameExact,
    closeElectronApp,
    defaultXtreamPassword,
    defaultXtreamUsername,
    expect,
    fillWorkspaceSearch,
    expectPathname,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForStalkerCatalog,
    waitForPortalDebugEvent,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    fetchStalkerCategoryFixture,
    fetchXtreamLiveFixture,
    fetchXtreamSeriesFixture,
    fetchXtreamVodFixture,
    getXtreamDateValue,
    getXtreamTitle,
} from './portal-mock-fixtures';

test.describe('Electron Catalog Sorting', () => {
    test('sorts Xtream live channels by server order and name, with persistence after revisit', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const fixture = await fetchXtreamLiveFixture(
            request,
            xtreamCredentials
        );
        const expectedServerOrder = fixture.items
            .map((item) => getXtreamTitle(item))
            .filter((title, index, titles) => titles.indexOf(title) === index)
            .slice(0, 5);
        const expectedAscending = fixture.items
            .map((item) => getXtreamTitle(item))
            .filter((title, index, titles) => titles.indexOf(title) === index)
            .sort(collator.compare)
            .slice(0, 5);
        const expectedDescending = fixture.items
            .map((item) => getXtreamTitle(item))
            .filter((title, index, titles) => titles.indexOf(title) === index)
            .sort(collator.compare)
            .reverse()
            .slice(0, 5);
        const app = await launchElectronApp(dataDir);

        try {
            await addXtreamPortal(app.mainWindow);
            await waitForXtreamWorkspaceReady(app.mainWindow);
            await openWorkspaceSection(app.mainWindow, 'Live TV');
            await clickCategoryByNameExact(
                app.mainWindow,
                fixture.categoryName
            );

            await expectVisibleChannelTitles(
                app.mainWindow,
                expectedServerOrder
            );

            await setLiveSortMode(app.mainWindow, 'Name A-Z');
            await expectVisibleChannelTitles(app.mainWindow, expectedAscending);

            await setLiveSortMode(app.mainWindow, 'Name Z-A');
            await expectVisibleChannelTitles(
                app.mainWindow,
                expectedDescending
            );

            await setLiveSortMode(app.mainWindow, 'Name A-Z');
            await openWorkspaceSection(app.mainWindow, 'Movies');
            await openWorkspaceSection(app.mainWindow, 'Live TV');
            await clickCategoryByNameExact(
                app.mainWindow,
                fixture.categoryName
            );
            await expectVisibleChannelTitles(app.mainWindow, expectedAscending);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('sorts Xtream VOD and series content, and keeps the chosen sort after revisiting the section', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const vodFixture = await fetchXtreamVodFixture(
            request,
            xtreamCredentials
        );
        const seriesFixture = await fetchXtreamSeriesFixture(
            request,
            xtreamCredentials
        );
        const expectedVodProviderOrder = vodFixture.items
            .map(getXtreamTitle)
            .slice(0, visibleComparisonSize);
        const expectedSeriesProviderOrder = seriesFixture.items
            .map(getXtreamTitle)
            .slice(0, visibleComparisonSize);
        const expectedVodDateDesc = [...vodFixture.items]
            .sort(
                (left, right) =>
                    getXtreamDateValue(right) - getXtreamDateValue(left)
            )
            .map((item) => getXtreamTitle(item))
            .slice(0, visibleComparisonSize);
        const expectedVodDateAsc = [...vodFixture.items]
            .sort(
                (left, right) =>
                    getXtreamDateValue(left) - getXtreamDateValue(right)
            )
            .map((item) => getXtreamTitle(item))
            .slice(0, visibleComparisonSize);
        const expectedVodNameAsc = [...vodFixture.items]
            .map((item) => getXtreamTitle(item))
            .sort(collator.compare)
            .slice(0, visibleComparisonSize);
        const expectedVodNameDesc = [...vodFixture.items]
            .map((item) => getXtreamTitle(item))
            .sort(collator.compare)
            .reverse()
            .slice(0, visibleComparisonSize);
        const expectedSeriesNameAsc = [...seriesFixture.items]
            .map((item) => getXtreamTitle(item))
            .sort(collator.compare)
            .slice(0, visibleComparisonSize);
        const app = await launchElectronApp(dataDir);

        try {
            await addXtreamPortal(app.mainWindow);
            await waitForXtreamWorkspaceReady(app.mainWindow);

            await openWorkspaceSection(app.mainWindow, 'Movies');
            await clickCategoryByNameExact(
                app.mainWindow,
                vodFixture.categoryName
            );
            await expectVisibleGridTitles(app.mainWindow, expectedVodDateDesc);
            expect(expectedVodProviderOrder).not.toEqual(expectedVodDateDesc);
            await app.mainWindow
                .getByRole('button', { name: 'Refine', exact: true })
                .click();
            const providerOrder = app.mainWindow.getByRole('menuitemradio', {
                name: 'Provider order',
                exact: true,
            });
            await expect(providerOrder).toBeVisible();
            await test.info().attach('xtream-catalog-sort-menu', {
                body: await app.mainWindow.screenshot(),
                contentType: 'image/png',
            });
            await providerOrder.click();
            await expectVisibleGridTitles(
                app.mainWindow,
                expectedVodProviderOrder
            );

            await setContentSortMode(
                app.mainWindow,
                'Date added (oldest first)'
            );
            await expectVisibleGridTitles(app.mainWindow, expectedVodDateAsc);

            await setContentSortMode(app.mainWindow, 'Name A-Z');
            await expectVisibleGridTitles(app.mainWindow, expectedVodNameAsc);

            await setContentSortMode(app.mainWindow, 'Name Z-A');
            await expectVisibleGridTitles(app.mainWindow, expectedVodNameDesc);

            await openWorkspaceSection(app.mainWindow, 'Series');
            await clickCategoryByNameExact(
                app.mainWindow,
                seriesFixture.categoryName
            );
            await setContentSortMode(app.mainWindow, 'Name A-Z');
            await expectVisibleGridTitles(
                app.mainWindow,
                expectedSeriesNameAsc
            );

            await setContentSortMode(app.mainWindow, 'Provider order');
            await expectVisibleGridTitles(
                app.mainWindow,
                expectedSeriesProviderOrder
            );

            await openWorkspaceSection(app.mainWindow, 'Live TV');
            await openWorkspaceSection(app.mainWindow, 'Series');
            await clickCategoryByNameExact(
                app.mainWindow,
                seriesFixture.categoryName
            );
            await expectVisibleGridTitles(
                app.mainWindow,
                expectedSeriesProviderOrder
            );
        } finally {
            await closeElectronApp(app);
        }
    });

    test('offers Stalker portal sort orders and movie watch refinement', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['stalker']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const portalSortOrders = [
            'Date added (latest first)',
            'Provider order',
            'Name A-Z',
        ];
        const sortRows = () => page.getByRole('menuitemradio');

        try {
            await addStalkerPortal(page);
            await waitForStalkerCatalog(page);

            const refine = page.getByRole('button', {
                name: 'Refine',
                exact: true,
            });
            await expect(refine).toBeVisible();
            await expect(
                page.getByRole('button', { name: 'Sort channels' })
            ).toHaveCount(0);
            await refine.click();
            // Portals sort on the server: only the orders they know.
            await expect(sortRows()).toContainText(portalSortOrders);
            const checkbox = page.getByRole('menuitemcheckbox', {
                name: 'Hide watched',
                exact: true,
            });
            await expect(checkbox).toBeEnabled();
            await expect(checkbox).toHaveAttribute('aria-checked', 'false');
            await expect(
                page.locator('.refine-rating-trigger, .refine-watch-trigger')
            ).toHaveCount(0);
            await checkbox.click();
            await expect(
                page.getByRole('button', {
                    name: 'Clear hide watched filter',
                    exact: true,
                })
            ).toBeVisible();

            await refine.click();
            await sortRows().filter({ hasText: 'Name A-Z' }).click();
            await expect(page.locator('.sort-refinement-chip')).toContainText(
                'Name A-Z'
            );

            // Series share the order; hide watched stays a Movies refinement.
            await openWorkspaceSection(page, 'Series');
            await expectPathname(page, /\/series$/);
            await expect(refine).toBeVisible();
            await expect(page.locator('.sort-refinement-chip')).toContainText(
                'Name A-Z'
            );
            await refine.click();
            await expect(sortRows()).toContainText(portalSortOrders);
            await expect(checkbox).toHaveCount(0);
            await page.keyboard.press('Escape');

            await openWorkspaceSection(page, 'Movies');
            await expectPathname(page, /\/vod$/);
            await expect(refine).toBeVisible();
            await expect(
                page.getByRole('button', {
                    name: 'Clear hide watched filter',
                    exact: true,
                })
            ).toBeVisible();
            await refine.click();
            await expect(checkbox).toHaveAttribute('aria-checked', 'true');
            await expect(
                sortRows().filter({ hasText: 'Name A-Z' })
            ).toHaveAttribute('aria-checked', 'true');
        } finally {
            await closeElectronApp(app);
        }
    });

    test('loads more Xtream catalog items on scroll and restores the spot after opening VOD and series details', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        // The 'large' scenario has 200 items per category — more than the
        // initial render window, so scrolling genuinely has to load more.
        const vodFixture = await fetchXtreamVodFixture(
            request,
            largeXtreamCredentials
        );
        const seriesFixture = await fetchXtreamSeriesFixture(
            request,
            largeXtreamCredentials
        );
        const app = await launchElectronApp(dataDir);

        try {
            await addXtreamPortal(app.mainWindow, {
                username: largeXtreamCredentials.username,
                password: largeXtreamCredentials.password,
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);

            await openWorkspaceSection(app.mainWindow, 'Movies');
            await clickCategoryByNameExact(
                app.mainWindow,
                vodFixture.categoryName
            );
            await expectCatalogGridReady(app.mainWindow);
            await expectNoCatalogPaginator(app.mainWindow);

            const vodSearchTitle = await firstVisibleGridTitle(app.mainWindow);
            await expectCatalogGrowsOnScroll(app.mainWindow);

            // In-category search filters the whole list and resets the scroll.
            await expectCatalogSearchResetsToFirstPage(
                app.mainWindow,
                vodSearchTitle
            );
            await expect
                .poll(() => getCatalogGridScrollTop(app.mainWindow))
                .toBeLessThan(2);
            await clearCatalogSearch(app.mainWindow);

            await expectDetailRoundTripRestoresScroll(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/
            );

            await openWorkspaceSection(app.mainWindow, 'Series');
            await clickCategoryByNameExact(
                app.mainWindow,
                seriesFixture.categoryName
            );
            await expectCatalogGridReady(app.mainWindow);
            await expectNoCatalogPaginator(app.mainWindow);
            await expectCatalogGrowsOnScroll(app.mainWindow);
            await expectDetailRoundTripRestoresScroll(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/series\/[^/]+\/[^/]+$/
            );
        } finally {
            await closeElectronApp(app);
        }
    });

    test('appends Stalker VOD and series portal pages on scroll and restores the spot after a detail round trip', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['stalker']);
        const vodFixture = await fetchStalkerCategoryFixture(request, 'vod');
        const seriesFixture = await fetchStalkerCategoryFixture(
            request,
            'series'
        );
        const app = await launchElectronApp(dataDir);

        try {
            await addStalkerPortal(app.mainWindow);
            await waitForStalkerCatalog(app.mainWindow);

            await openWorkspaceSection(app.mainWindow, 'Movies');
            await clickCategoryByVisibleName(
                app.mainWindow,
                vodFixture.categoryName
            );
            await expectCatalogGridReady(app.mainWindow);
            await expectNoCatalogPaginator(app.mainWindow);
            const vodSearchTitle = await firstVisibleGridTitle(app.mainWindow);

            await expectStalkerCatalogAppendsOnScroll(app.mainWindow, {
                categoryId: vodFixture.categoryId,
                type: 'vod',
            });
            await expectStalkerCatalogSearchResetsToFirstPage(app.mainWindow, {
                categoryId: vodFixture.categoryId,
                title: vodSearchTitle,
                type: 'vod',
            });
            await clearCatalogSearch(app.mainWindow);
            await expectDetailRoundTripRestoresScroll(
                app.mainWindow,
                undefined,
                vodFixture.totalItems
            );

            await openWorkspaceSection(app.mainWindow, 'Series');
            await clickCategoryByVisibleName(
                app.mainWindow,
                seriesFixture.categoryName
            );
            await expectCatalogGridReady(app.mainWindow);
            await expectNoCatalogPaginator(app.mainWindow);
            await expectStalkerCatalogAppendsOnScroll(app.mainWindow, {
                categoryId: seriesFixture.categoryId,
                type: 'series',
            });
            await expectDetailRoundTripRestoresScroll(
                app.mainWindow,
                undefined,
                seriesFixture.totalItems
            );
        } finally {
            await closeElectronApp(app);
        }
    });
});

const collator = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: 'base',
});
const visibleComparisonSize = 8;
const xtreamCredentials = {
    username: defaultXtreamUsername,
    password: defaultXtreamPassword,
};
// Mock-server scenario with 200 items per category (see xtream-mock-server
// scenarios.ts) — large enough that the infinite-scroll window must grow.
const largeXtreamCredentials = {
    username: 'large',
    password: 'large',
};

async function setLiveSortMode(
    page: Page,
    label: 'Server order' | 'Name A-Z' | 'Name Z-A'
): Promise<void> {
    await page.getByRole('button', { name: 'Sort channels' }).click();
    await page.getByRole('menuitemradio', { name: label, exact: true }).click();
}

async function setContentSortMode(
    page: Page,
    label:
        | 'Date added (latest first)'
        | 'Date added (oldest first)'
        | 'Provider order'
        | 'Name A-Z'
        | 'Name Z-A'
): Promise<void> {
    await page.getByRole('button', { name: 'Refine', exact: true }).click();
    await page.getByRole('menuitemradio', { name: label, exact: true }).click();
}

async function expectVisibleChannelTitles(
    page: Page,
    expectedTitles: string[]
): Promise<void> {
    await expect
        .poll(async () => {
            const titles = await visibleChannelTitles(page);
            return titles.slice(0, expectedTitles.length);
        })
        .toEqual(expectedTitles);
}

async function expectVisibleGridTitles(
    page: Page,
    expectedTitles: string[]
): Promise<void> {
    await expect
        .poll(async () => {
            const titles = await visibleGridTitles(page);
            return titles.slice(0, expectedTitles.length);
        })
        .toEqual(expectedTitles);
}

async function expectCatalogGridReady(page: Page): Promise<void> {
    await expect(
        page.locator('.category-content-layout mat-card').first()
    ).toBeVisible({
        timeout: 20000,
    });
}

async function expectCatalogSearchResetsToFirstPage(
    page: Page,
    title: string
): Promise<void> {
    await fillWorkspaceSearch(page, title);
    await expectCatalogSearchQuery(page, title);
    await expectCatalogPageQuery(page, null);
    await expect(catalogGridCardByTitle(page, title).first()).toBeVisible({
        timeout: 20000,
    });
}

async function expectNoCatalogPaginator(page: Page): Promise<void> {
    await expect(
        page.locator('.category-content-header mat-paginator')
    ).toHaveCount(0);
}

function catalogCardCount(page: Page): Promise<number> {
    return page.locator('.category-content-layout mat-card').count();
}

/**
 * Scrolls the catalog grid to its bottom and expects the infinite-scroll
 * window to append more cards. Returns the grown card count.
 */
async function expectCatalogGrowsOnScroll(page: Page): Promise<number> {
    const grid = catalogGrid(page);

    await expect(grid).toBeVisible({ timeout: 20000 });
    const countBefore = await catalogCardCount(page);
    await grid.evaluate((element: HTMLElement) => {
        element.scrollTo({ top: element.scrollHeight });
    });
    await expect
        .poll(() => catalogCardCount(page), { timeout: 20000 })
        .toBeGreaterThan(countBefore);

    return catalogCardCount(page);
}

/** The category's item total, as the catalog header's subtitle states it. */
async function catalogTotalItems(page: Page): Promise<number> {
    const totalText = await page
        .locator('.category-content-header .category-subtitle')
        .first()
        .textContent();
    return Number(/\d+/.exec(totalText ?? '')?.[0] ?? 0);
}

/**
 * Scrolls the catalog grid to its bottom. While the category still has items
 * to load, the infinite-scroll window must append more cards. The poster grid
 * requests the next page two rows ahead, so a small category (the Stalker
 * mock's 40 items) can already be complete after its first scroll: then every
 * item must be rendered and there is nothing left to append. `expectedTotal`,
 * the size the portal itself reports, keeps the app's own subtitle honest (it
 * drops to the loaded count when an append stalls). Returns the card count.
 */
async function scrollCatalogToEnd(
    page: Page,
    expectedTotal?: number
): Promise<number> {
    const grid = catalogGrid(page);
    await expect(grid).toBeVisible({ timeout: 20000 });
    const totalItems = await catalogTotalItems(page);
    if (expectedTotal !== undefined) {
        expect(totalItems).toBe(expectedTotal);
    }
    const countBefore = await catalogCardCount(page);
    if (!(totalItems > 0) || countBefore < totalItems) {
        return expectCatalogGrowsOnScroll(page);
    }

    expect(countBefore).toBe(totalItems);
    await grid.evaluate((element: HTMLElement) => {
        element.scrollTo({ top: element.scrollHeight });
    });
    return countBefore;
}

/**
 * From a grown, scrolled-down grid: opens a visible (bottom) card's detail,
 * navigates back, and expects both the render window and the scroll offset to
 * be restored instead of landing back at the top of page one.
 */
async function expectDetailRoundTripRestoresScroll(
    page: Page,
    detailPathname?: RegExp,
    expectedTotal?: number
): Promise<void> {
    const grownCount = await scrollCatalogToEnd(page, expectedTotal);
    await expect.poll(() => getCatalogGridScrollTop(page)).toBeGreaterThan(100);

    // The last card is already in view at the bottom — clicking it does not
    // make Playwright scroll the grid back to the top first.
    await page.locator('.category-content-layout mat-card').last().click();
    if (detailPathname) {
        // Xtream details are routed; Stalker details render inline on the
        // same URL, so callers without a pathname skip the assertion.
        await expectPathname(page, detailPathname);
    }
    await goBackFromDetail(page);

    await expectCatalogGridReady(page);
    await expectCatalogPageQuery(page, null);
    await expect
        .poll(() => catalogCardCount(page), { timeout: 20000 })
        .toBeGreaterThanOrEqual(grownCount);
    await expect
        .poll(() => getCatalogGridScrollTop(page), { timeout: 20000 })
        .toBeGreaterThan(100);
}

/**
 * Proves the Stalker grid accumulates portal pages: either the measured
 * auto-fill already fetched past page one, or scrolling to the bottom does.
 * Portal pages hold 14 items, so any larger count means appends happened.
 */
async function expectStalkerCatalogAppendsOnScroll(
    page: Page,
    options: { categoryId: string; type: 'series' | 'vod' }
): Promise<void> {
    const grid = catalogGrid(page);
    await expect(grid).toBeVisible({ timeout: 20000 });

    const totalItems = await catalogTotalItems(page);
    const countBefore = await catalogCardCount(page);
    if (countBefore < totalItems) {
        await grid.evaluate((element: HTMLElement) => {
            element.scrollTo({ top: element.scrollHeight });
        });
        await expect
            .poll(() => catalogCardCount(page), { timeout: 20000 })
            .toBeGreaterThan(countBefore);
    }

    await waitForPortalDebugEvent(page, {
        provider: 'stalker',
        operation: 'get_ordered_list',
        predicate: (event) => {
            const requestPayload = event.request as {
                params?: Record<string, string | number>;
            };

            return (
                requestPayload.params?.['type'] === options.type &&
                String(requestPayload.params?.['category']) ===
                    options.categoryId &&
                Number(requestPayload.params?.['p'] ?? 0) >= 2
            );
        },
    });
    expect(await catalogCardCount(page)).toBeGreaterThan(14);
}

async function expectStalkerCatalogSearchResetsToFirstPage(
    page: Page,
    options: { categoryId: string; title: string; type: 'series' | 'vod' }
): Promise<void> {
    await expectCatalogSearchResetsToFirstPage(page, options.title);
    await waitForPortalDebugEvent(page, {
        provider: 'stalker',
        operation: 'get_ordered_list',
        predicate: (event) => {
            const requestPayload = event.request as {
                params?: Record<string, string | number>;
            };

            return (
                requestPayload.params?.['type'] === options.type &&
                String(requestPayload.params?.['category']) ===
                    options.categoryId &&
                requestPayload.params?.['search'] === options.title &&
                String(requestPayload.params?.['p']) === '1'
            );
        },
    });
}

async function clearCatalogSearch(page: Page): Promise<void> {
    await fillWorkspaceSearch(page, '');
    await expectCatalogSearchQuery(page, null);
    await expectCatalogPageQuery(page, null);
}

async function expectCatalogPageQuery(
    page: Page,
    expectedPage: string | null
): Promise<void> {
    await expect
        .poll(() => new URL(page.url()).searchParams.get('page'))
        .toBe(expectedPage);
}

async function expectCatalogSearchQuery(
    page: Page,
    expectedSearch: string | null
): Promise<void> {
    await expect
        .poll(() => new URL(page.url()).searchParams.get('q'))
        .toBe(expectedSearch);
}

async function firstVisibleGridTitle(page: Page): Promise<string> {
    // Category selection updates before its response replaces the old grid.
    // Unlike allInnerTexts(), this waits through that empty transition.
    const title = page
        .locator('.category-content-layout mat-card .title')
        .first();
    await expect(title).toBeVisible({ timeout: 20000 });
    return (await title.innerText()).trim();
}

async function goBackFromDetail(page: Page): Promise<void> {
    // Return to the list: the header's Back is route-level in browse and
    // watch alike (closing the player is the bar's own Close button).
    const backButton = page.getByTestId('workspace-header-back');

    await expect(backButton).toBeVisible({ timeout: 20000 });
    try {
        await backButton.click({ timeout: 5000 });
    } catch {
        await backButton.evaluate((button: HTMLButtonElement) =>
            button.click()
        );
    }
}

async function clickCategoryByVisibleName(
    page: Page,
    categoryName: string
): Promise<void> {
    const category = page
        .locator('app-workspace-context-panel .category-item:visible')
        .filter({
            has: page.locator('.nav-item-label', {
                hasText: new RegExp(`^\\s*${escapeRegex(categoryName)}\\s*$`),
            }),
        })
        .first();

    await expect(category).toBeVisible({ timeout: 20000 });
    await category.click();
    await expect.poll(() => category.getAttribute('aria-current')).toBe('true');
}

function catalogGrid(page: Page) {
    return page.locator('app-category-content-view app-grid-list').first();
}

function catalogGridCardByTitle(page: Page, title: string) {
    return page.locator('.category-content-layout mat-card').filter({
        has: page.locator('.title', {
            hasText: new RegExp(`^\\s*${escapeRegex(title)}\\s*$`),
        }),
    });
}

async function getCatalogGridScrollTop(page: Page): Promise<number> {
    return catalogGrid(page).evaluate((element: HTMLElement) =>
        Math.round(element.scrollTop)
    );
}

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function visibleChannelTitles(page: Page): Promise<string[]> {
    return page
        .locator('[data-test-id="channel-item"] .channel-name')
        .allInnerTexts()
        .then((titles: string[]) =>
            uniqueTitles(titles.map((title) => title.trim()))
        );
}

async function visibleGridTitles(page: Page): Promise<string[]> {
    return page
        .locator('.category-content-layout mat-card .title')
        .allInnerTexts()
        .then((titles: string[]) =>
            uniqueTitles(titles.map((title) => title.trim()))
        );
}

function uniqueTitles(titles: string[]): string[] {
    const seen = new Set<string>();

    return titles.filter((title) => {
        if (seen.has(title)) {
            return false;
        }

        seen.add(title);
        return true;
    });
}
