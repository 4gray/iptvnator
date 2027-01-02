import {
    addStalkerPortal,
    addXtreamPortal,
    clickCategoryByNameExact,
    clickGridListCardByTitle,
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
} from './electron-test-fixtures';
import { fetchXtreamVodFixture, getXtreamTitle } from './portal-mock-fixtures';

/** Both mocks list the same fictional films under these accounts. */
const ACCOUNT = { username: 'marketing', password: 'marketing' };
const MARKETING_MAC = '00:1A:79:00:00:07';
const STALKER_MOVIE_ID = 29_000;
const STALKER_CATEGORY = 'Action & Mystery';

/**
 * A Stalker portal with a finished local copy (a lab) takes part in "Where to
 * watch" of an Xtream movie: its copy is listed, checked and played there.
 */
test('@stalker @electron lists, checks and plays the copy of a Stalker portal', async ({
    dataDir,
    request,
}, testInfo) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream', 'stalker']);
    const vodFixture = await fetchXtreamVodFixture(request, ACCOUNT);
    const movieTitle = getXtreamTitle(vodFixture.items[0]);
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await addStalkerPortal(page, {
            name: 'Box Portal',
            macAddress: MARKETING_MAC,
        });
        await page.waitForURL(/\/stalker\/[^/]+\/vod/);
        const portalId = /\/stalker\/([^/]+)\//.exec(page.url())?.[1] ?? '';
        await openSettings(page);
        await openSettingsSection(page, 'labs');
        await setSwitch(
            page.getByTestId('labs-stalkerCatalog-toggle').getByRole('switch'),
            true
        );

        // What a finished sync stores; the crawl itself is slow on purpose.
        await page.evaluate(
            ([playlistId, id, title]) =>
                window.electron.dbSaveStalkerCatalogPage(playlistId, {
                    type: 'vod',
                    status: 'complete',
                    run: 1,
                    nextPage: 1,
                    total: 1,
                    items: [
                        {
                            providerId: String(id),
                            title: `${title} 4K`,
                            categoryId: '2901',
                            added: null,
                            payload: {
                                id: String(id),
                                name: `${title} 4K`,
                                category_id: '2901',
                                cmd: `ffrt4://vod/${id}/index.m3u8`,
                            },
                        },
                    ],
                }),
            [portalId, STALKER_MOVIE_ID, movieTitle] as const
        );

        await addXtreamPortal(page, { ...ACCOUNT, name: 'Home Portal' });
        await waitForXtreamWorkspaceReady(page);
        await page.getByRole('link', { name: 'Movies', exact: true }).click();
        await clickCategoryByNameExact(page, vodFixture.categoryName);
        await clickGridListCardByTitle(page, movieTitle);

        const list = page.locator('app-vod-source-list');
        const names = list.locator('.copy__name');
        await expect(names).toHaveText(['Home Portal', 'Box Portal'], {
            timeout: 20_000,
        });
        const copy = list
            .locator('app-vod-source-list-row')
            .filter({ hasText: 'Box Portal' });
        await expect(copy).toContainText('4K, from the title');

        // The portal is asked for a link first, the link is what is checked.
        await copy.getByRole('button', { name: 'Check' }).click();
        await expect(copy).toContainText('Available', { timeout: 20_000 });
        await expect(copy.getByRole('button', { name: 'Check' })).toHaveCount(
            0
        );
        await list.scrollIntoViewIfNeeded();
        await page.screenshot({
            animations: 'disabled',
            path: testInfo.outputPath('where-to-watch-stalker.png'),
        });

        await copy.getByRole('button', { name: 'Watch' }).click();
        const player = page.locator('app-portal-inline-player');
        await expect(player).toBeVisible();
        await expect(names).toHaveText(['Box Portal', 'Home Portal']);
        const video = player.locator('video').first();
        const streamUrl = `${stalkerMockServer}/stream/tv-video.webm`;
        await expect(video).toHaveJSProperty('currentSrc', streamUrl);
        await expect
            .poll(() =>
                video.evaluate(
                    (element: HTMLVideoElement) => element.currentTime
                )
            )
            .toBeGreaterThan(0);

        // The pinned copy is found again and starts from the page's Play.
        await copy
            .getByRole('button', { name: 'Make this the main source' })
            .click();
        await page.getByRole('link', { name: 'Movies', exact: true }).click();
        await clickCategoryByNameExact(page, vodFixture.categoryName);
        await clickGridListCardByTitle(page, movieTitle);
        await expect(player).toHaveCount(0);
        await expect(names).toHaveText(['Box Portal', 'Home Portal'], {
            timeout: 30_000,
        });
        await page.locator('[data-testid="vod-primary-action"]').click();
        await expect(video).toHaveJSProperty('currentSrc', streamUrl);
    } finally {
        await closeElectronApp(app);
    }
});

/** The other way round: the page of a Stalker movie, with no lab involved. */
test('@stalker @electron lists, plays and pins an Xtream copy on a Stalker movie page', async ({
    dataDir,
    request,
}, testInfo) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream', 'stalker']);
    const { items } = await fetchXtreamVodFixture(request, ACCOUNT);
    const movieTitle = getXtreamTitle(items[0]);
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await addXtreamPortal(page, { ...ACCOUNT, name: 'Home Portal' });
        await waitForXtreamWorkspaceReady(page);
        await addStalkerPortal(page, {
            name: 'Box Portal',
            macAddress: MARKETING_MAC,
        });
        await page.waitForURL(/\/stalker\/[^/]+\/vod/);
        const openMovie = async () => {
            await page
                .locator('app-workspace-context-panel .category-item')
                .filter({ hasText: STALKER_CATEGORY })
                .click();
            await clickGridListCardByTitle(page, movieTitle);
        };
        await openMovie();

        const list = page.locator('app-vod-source-list');
        const names = list.locator('.copy__name');
        await expect(names).toHaveText(['Box Portal', 'Home Portal'], {
            timeout: 20_000,
        });
        await expect(page.locator('app-vod-source-line')).toContainText(
            'Box Portal'
        );
        const row = (name: string) =>
            list.locator('app-vod-source-list-row').filter({ hasText: name });
        await row('Home Portal').getByRole('button', { name: 'Check' }).click();
        await expect(row('Home Portal')).toContainText('Available', {
            timeout: 20_000,
        });
        await list.scrollIntoViewIfNeeded();
        await page.screenshot({
            animations: 'disabled',
            path: testInfo.outputPath('where-to-watch-stalker-page.png'),
        });

        // The mock lists its Xtream films as MKV, which the browser player
        // refuses: the error screen then offers the page's own copy.
        const player = page.locator('app-portal-inline-player');
        const tryAnother = player.getByText('Try another source');
        await row('Home Portal').getByRole('button', { name: 'Watch' }).click();
        await expect(names).toHaveText(['Home Portal', 'Box Portal']);
        await expect(tryAnother).toBeVisible();
        await player
            .getByRole('button', { name: 'Play from this source' })
            .click();
        await expect(names).toHaveText(['Box Portal', 'Home Portal']);
        const video = player.locator('video').first();
        await expect(video).toHaveJSProperty(
            'currentSrc',
            `${stalkerMockServer}/stream/tv-video.webm`
        );
        await expect
            .poll(() =>
                video.evaluate(
                    (element: HTMLVideoElement) => element.currentTime
                )
            )
            .toBeGreaterThan(0);
        await expect(row('Box Portal')).toContainText('Playing');

        // A pin decides what Play starts the next time the movie is opened.
        await row('Home Portal')
            .getByRole('button', { name: 'Make this the main source' })
            .click();
        await page.getByRole('link', { name: 'Movies', exact: true }).click();
        await openMovie();
        await expect(player).toHaveCount(0);
        await expect(names).toHaveText(['Home Portal', 'Box Portal'], {
            timeout: 30_000,
        });
        await page.locator('[data-testid="vod-primary-action"]').click();
        await expect(tryAnother).toBeVisible();
        await expect(names).toHaveText(['Home Portal', 'Box Portal']);
    } finally {
        await closeElectronApp(app);
    }
});
