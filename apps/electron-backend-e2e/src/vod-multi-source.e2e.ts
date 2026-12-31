import {
    addXtreamPortal,
    clickCategoryByNameExact,
    clickGridListCardByTitle,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    fetchXtreamVodFixture,
    getXtreamTitle,
    pickDistinctTitles,
} from './portal-mock-fixtures';
import { openAppUrl, startStoppablePortal } from './support/stoppable-portal';
import { applyTheme, expectTextContrast } from './theme-contrast';

/**
 * `multisrc1` and `multisrc2` are two distinct credential pairs that share one
 * faker seed, so both portals generate an IDENTICAL catalog. That overlap is
 * the whole premise of this feature: the same movie in two playlists.
 */
const portalA = { username: 'multisrc1', password: 'multisrc1' };
const portalB = { username: 'multisrc2', password: 'multisrc2' };

test.describe('VOD multi-source', () => {
    test('offers the same movie from another playlist and switches to it', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const vodFixture = await fetchXtreamVodFixture(request, portalA);
        const [movieTitle] = pickDistinctTitles(
            vodFixture.items,
            getXtreamTitle
        );
        const app = await launchElectronApp(dataDir);

        try {
            await addXtreamPortal(app.mainWindow, {
                ...portalA,
                name: 'Multi Source A',
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);

            // The second portal is what makes an alternative exist at all.
            await addXtreamPortal(app.mainWindow, {
                ...portalB,
                name: 'Multi Source B',
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);

            await app.mainWindow
                .getByRole('link', { name: 'Movies', exact: true })
                .click();
            await clickCategoryByNameExact(
                app.mainWindow,
                vodFixture.categoryName
            );
            await clickGridListCardByTitle(app.mainWindow, movieTitle);
            await app.mainWindow.waitForURL(
                /\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/
            );

            // Discovery is lazy: the list joins the page after its details.
            const list = app.mainWindow.locator('app-vod-source-list');
            await expect(list).toBeVisible({ timeout: 20000 });
            await expect(list.getByRole('heading', { level: 2 })).toHaveText(
                'Where to watch'
            );
            // Portal B was added last and is active, so its copy leads.
            const names = list.locator('.copy__name');
            await expect(names).toHaveText([
                'Multi Source B',
                'Multi Source A',
            ]);
            const current = list
                .locator('app-vod-source-list-row')
                .filter({ hasText: 'Current' });
            await expect(current).toContainText('Multi Source B');
            const line = app.mainWindow.locator('app-vod-source-line');
            await expect(line).toContainText('Multi Source B');
            await expect(line).toContainText('also found in 1 other source');

            // The menu no longer repeats the list.
            await app.mainWindow
                .locator('[data-testid="vod-more-menu"]')
                .click();
            await expect(
                app.mainWindow.locator('[data-test-id="vod-menu-copy-url"]')
            ).toBeVisible();
            await expect(
                app.mainWindow.locator('[data-test-id="vod-menu-sources"]')
            ).toHaveCount(0);
            await app.mainWindow.keyboard.press('Escape');

            await list
                .locator('app-vod-source-list-row')
                .filter({ hasText: 'Multi Source A' })
                .getByRole('button', { name: 'Watch' })
                .click();
            await expect(
                app.mainWindow.locator('app-portal-inline-player')
            ).toBeVisible();
            await expect(names).toHaveText([
                'Multi Source A',
                'Multi Source B',
            ]);
            const trigger = app.mainWindow.locator(
                'app-portal-inline-player .sources-chip'
            );
            await expect(trigger).toBeVisible();
            for (const theme of ['light', 'dark'] as const) {
                await applyTheme(app.mainWindow, theme);
                await trigger.click();
                await expect(trigger).toHaveAttribute('aria-expanded', 'true');
                await expect(trigger).toHaveCSS(
                    'border-top-left-radius',
                    '10px'
                );
                await expectTextContrast(
                    trigger.locator('.sources-chip__label')
                );
                await expectTextContrast(
                    trigger.locator('.sources-chip__count')
                );
                await app.mainWindow.keyboard.press('Escape');
                await expect(trigger).toHaveAttribute('aria-expanded', 'false');
            }
        } finally {
            await closeElectronApp(app);
        }
    });

    test('lists a source that is down last, under its own heading', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(150_000);
        await resetMockServers(request, ['xtream']);
        const vodFixture = await fetchXtreamVodFixture(request, portalA);
        const [movieTitle] = pickDistinctTitles(
            vodFixture.items,
            getXtreamTitle
        );
        const oldPortal = await startStoppablePortal();
        let app = await launchElectronApp(dataDir);
        try {
            for (const portal of [
                { ...portalA, name: 'Old Portal', serverUrl: oldPortal.url },
                { ...portalA, name: 'Nova TV' },
                { ...portalB, name: 'Home Portal' },
            ]) {
                await addXtreamPortal(app.mainWindow, portal);
                await waitForXtreamWorkspaceReady(app.mainWindow);
            }
            const homeUrl = app.mainWindow.url();

            // A restart drops the check result that is less than a minute old.
            await closeElectronApp(app);
            await oldPortal.stop();
            app = await launchElectronApp(dataDir);
            const page = app.mainWindow;
            await openAppUrl(page, homeUrl);
            await waitForXtreamWorkspaceReady(page);
            await page
                .getByRole('link', { name: 'Movies', exact: true })
                .click();
            await clickCategoryByNameExact(page, vodFixture.categoryName);
            await clickGridListCardByTitle(page, movieTitle);

            const list = page.locator('app-vod-source-list');
            await expect(
                list.locator('[data-test-id="sources-unreachable"]')
            ).toHaveText('Not responding', { timeout: 30_000 });
            await expect(
                list.locator('.copy__name, .copies__heading')
            ).toHaveText([
                /Home Portal/,
                /Nova TV/,
                /Not responding/,
                /Old Portal/,
            ]);
            for (const theme of ['light', 'dark'] as const) {
                await applyTheme(page, theme);
                await list.scrollIntoViewIfNeeded();
                await page.screenshot({
                    animations: 'disabled',
                    path: testInfo.outputPath(`sources-${theme}.png`),
                });
            }
        } finally {
            await closeElectronApp(app);
            await oldPortal.stop().catch(() => undefined);
        }
    });

    test('switches between the versions one portal lists', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const versions = { username: 'versions', password: 'versions' };
        const vodFixture = await fetchXtreamVodFixture(request, versions);
        const hdTitle = vodFixture.items
            .map(getXtreamTitle)
            .find((title) => title.endsWith(' HD'));
        expect(hdTitle).toBeDefined();
        const app = await launchElectronApp(dataDir);

        try {
            const page = app.mainWindow;
            await addXtreamPortal(page, { ...versions, name: 'One Portal' });
            await waitForXtreamWorkspaceReady(page);
            await page
                .getByRole('link', { name: 'Movies', exact: true })
                .click();
            await clickCategoryByNameExact(page, vodFixture.categoryName);
            await clickGridListCardByTitle(page, hdTitle as string);

            // No other playlist has the film: the versions alone bring the
            // button, and it names the copy Play starts.
            const button = page.locator('[data-testid="vod-versions"] button');
            await expect(button).toContainText('720p', { timeout: 20000 });
            await expect(button).toContainText('3 versions');

            await button.click();
            const list = page.locator('app-vod-source-list');
            await expect(list.locator('section')).toBeFocused();
            await expect(list).toBeInViewport();
            const copies = list.locator('app-vod-source-list-row');
            await expect(copies).toHaveCount(3);
            const uhd = copies.filter({ hasText: '4K' });
            await uhd
                .getByRole('button', { name: 'Make this the main source' })
                .click();
            // A guess from the title until the portal has been asked.
            await expect(button).toContainText('~4K');

            await page.locator('[data-testid="vod-primary-action"]').click();
            await expect(
                page.locator('app-portal-inline-player')
            ).toBeVisible();
            await expect(button).toContainText('4K');
            await expect(button).not.toContainText('~');
            await expect(
                page.locator('app-content-about [data-testid="vod-quality"]')
            ).toHaveText('4K · HEVC');
        } finally {
            await closeElectronApp(app);
        }
    });

    test('offers no other sources when only one playlist has the movie', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const vodFixture = await fetchXtreamVodFixture(request, portalA);
        const [movieTitle] = pickDistinctTitles(
            vodFixture.items,
            getXtreamTitle
        );
        const app = await launchElectronApp(dataDir);

        try {
            await addXtreamPortal(app.mainWindow, {
                ...portalA,
                name: 'Multi Source A',
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);

            await app.mainWindow
                .getByRole('link', { name: 'Movies', exact: true })
                .click();
            await clickCategoryByNameExact(
                app.mainWindow,
                vodFixture.categoryName
            );
            await clickGridListCardByTitle(app.mainWindow, movieTitle);
            await app.mainWindow.waitForURL(
                /\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/
            );

            // One copy: a line among the credits, no list of one.
            await expect(
                app.mainWindow.locator('.play-btn').first()
            ).toBeVisible({ timeout: 20000 });
            const line = app.mainWindow.locator('app-vod-source-line');
            await expect(line).toContainText('Multi Source A', {
                timeout: 20000,
            });
            // The mock's stream leads to a public host, so the verdict depends
            // on the network; that there is one does not.
            await line.getByRole('button', { name: 'Check' }).click();
            await expect(line).toContainText(/Available|Could not check/, {
                timeout: 20000,
            });
            await expect(
                app.mainWindow.locator('app-vod-source-list')
            ).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('shows one card for the versions of a movie when the setting is on', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const versions = { username: 'versions', password: 'versions' };
        const vodFixture = await fetchXtreamVodFixture(request, versions);
        const hdTitle = vodFixture.items
            .map(getXtreamTitle)
            .find((title) => title.endsWith(' HD')) as string;
        const film = hdTitle.slice(0, -' HD'.length);
        const app = await launchElectronApp(dataDir);

        try {
            const page = app.mainWindow;
            await addXtreamPortal(page, { ...versions, name: 'One Portal' });
            await waitForXtreamWorkspaceReady(page);
            await page
                .getByRole('link', { name: 'Movies', exact: true })
                .click();
            await clickCategoryByNameExact(page, vodFixture.categoryName);
            const cards = page
                .locator('app-grid-list mat-card')
                .filter({ hasText: film });
            await expect(cards).toHaveCount(3);

            const setGrouping = async (on: boolean) => {
                await openSettings(page);
                await openSettingsSection(page, 'appearance');
                const toggle = page
                    .getByTestId('group-versions-toggle')
                    .getByRole('switch');
                await expect(toggle).toBeChecked({ checked: !on });
                await toggle.click();
                await saveSettings(page);
                await page.getByTestId('workspace-header-back').click();
            };
            await setGrouping(true);
            await expect(cards).toHaveCount(1);
            await expect(
                cards.locator('[data-test-id="grid-version-formats"]')
            ).toHaveText('4K · FHD · HD');
            await expect(cards.locator('.title')).toHaveText(film);

            // The card leads to the page that offers every version.
            await cards.click();
            await expect(
                page.locator('[data-testid="vod-versions"] button')
            ).toContainText('3 versions', { timeout: 20000 });

            await page
                .getByRole('link', { name: 'Movies', exact: true })
                .click();
            await clickCategoryByNameExact(page, vodFixture.categoryName);
            await setGrouping(false);
            await expect(cards).toHaveCount(3);
        } finally {
            await closeElectronApp(app);
        }
    });
});
