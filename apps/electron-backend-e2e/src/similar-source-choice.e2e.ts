import { createServer, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
    addStalkerPortal,
    addXtreamPortal,
    clickCategoryById,
    clickGridListCardByTitle,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import {
    fetchStalkerCategoryFixture,
    fetchXtreamVodFixture,
    getStalkerTitle,
    getXtreamTitle,
} from './portal-mock-fixtures';
import { applyTheme } from './theme-contrast';

/** An Xtream portal that passes the mock server on until it is stopped. */
async function startStoppablePortal() {
    const server = createServer((incoming, response) => {
        const upstream = httpRequest(
            new URL(incoming.url ?? '/', xtreamMockServer),
            { method: incoming.method, headers: { connection: 'close' } },
            (answer) => {
                response.writeHead(answer.statusCode ?? 502, answer.headers);
                answer.pipe(response);
            }
        );
        upstream.on('error', () => response.destroy());
        incoming.pipe(upstream);
    });
    await new Promise<void>((resolve) =>
        server.listen(0, 'localhost', resolve)
    );
    const { port } = server.address() as AddressInfo;
    return {
        url: `http://localhost:${port}`,
        stop: () => {
            server.closeAllConnections();
            return new Promise<void>((resolve) =>
                server.close(() => resolve())
            );
        },
    };
}

test('@stalker @electron a recommendation opens in a source that answers', async ({
    dataDir,
    request,
}, testInfo) => {
    test.setTimeout(150_000);
    const stalker = await fetchStalkerCategoryFixture(request, 'vod');
    const credentials = { username: 'marketing', password: 'marketing' };
    const xtream = await fetchXtreamVodFixture(request, credentials);
    const title = getStalkerTitle(stalker.items[0]);
    const localTitle = getStalkerTitle(stalker.items[1]);
    const otherTitle = getXtreamTitle(xtream.items[0]);
    const year = (stalker.items[0] as { year?: string }).year;
    const movie = {
        id: 92001,
        title,
        original_title: title,
        ...(year ? { release_date: `${year}-01-01` } : {}),
        original_language: 'en',
        overview: 'Fictional movie metadata.',
    };
    const oldPortal = await startStoppablePortal();
    let app = await launchElectronApp(dataDir);
    let page = app.mainWindow;
    try {
        // Imported first, so its copy is the first one the database returns.
        await addXtreamPortal(page, {
            ...credentials,
            name: 'Old Portal',
            serverUrl: oldPortal.url,
        });
        await waitForXtreamWorkspaceReady(page);
        await goToDashboard(page);
        await addXtreamPortal(page, { ...credentials, name: 'Nova TV' });
        await waitForXtreamWorkspaceReady(page);
        await openSettings(page);
        await openSettingsSection(page, 'tmdb');
        await setSwitch(
            page.getByTestId('tmdb-enabled').getByRole('switch'),
            true
        );
        await page.getByTestId('tmdb-api-key').fill('fictional-e2e-key');
        await saveSettings(page);
        await goToDashboard(page);
        await addStalkerPortal(page, { name: 'Fictional Stalker Portal' });
        await page.waitForURL(/\/stalker\/.*\/vod/);

        // The portal dies between two sessions: a restart drops the
        // minute-old check result, and the app opens on the kept one.
        const stalkerCatalog = page.url();
        await closeElectronApp(app);
        await oldPortal.stop();
        app = await launchElectronApp(dataDir);
        page = app.mainWindow;
        await page.route('https://api.themoviedb.org/**', (route) => {
            const url = new URL(route.request().url());
            return route.fulfill({
                json: url.pathname.includes('/search/')
                    ? { results: [movie] }
                    : {
                          ...movie,
                          recommendations: {
                              results: [localTitle, otherTitle].map(
                                  (title, index) => ({
                                      id: 92002 + index,
                                      title,
                                  })
                              ),
                          },
                      },
            });
        });
        // Straight to the catalog: the Sources page would run the checks.
        await page.evaluate((url) => {
            history.pushState(null, '', url);
            dispatchEvent(new PopStateEvent('popstate'));
        }, stalkerCatalog);
        await clickCategoryById(page, stalker.categoryId);
        await clickGridListCardByTitle(page, title);
        const rail = page.getByTestId('tmdb-similar');
        await expect(rail.locator('.similar-card__title')).toHaveText([
            localTitle,
            otherTitle,
        ]);
        await expect(rail.locator('.similar-card__source')).toHaveText(
            ['This source', 'Nova TV'],
            { timeout: 30_000 }
        );
        await expect(
            page.getByText('Success! Configuration was saved.')
        ).toBeHidden();
        await rail.scrollIntoViewIfNeeded();
        await applyTheme(page, 'dark');
        await page.screenshot({
            animations: 'disabled',
            path: testInfo.outputPath('similar-source-choice.png'),
        });

        await rail.locator('.similar-card').last().click();
        await expect(
            page.getByRole('heading', { name: otherTitle, exact: true })
        ).toBeVisible();
        await expect(page.locator('body')).toContainText('Nova TV');
        await expect(page.locator('body')).not.toContainText('Old Portal');
    } finally {
        await closeElectronApp(app);
        await oldPortal.stop().catch(() => undefined);
    }
});
