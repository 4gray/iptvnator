import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    defaultXtreamPortalName,
    expect,
    launchElectronApp,
    resetMockServers,
    restartElectronApp,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import type { LaunchedElectronApp } from './electron-test-fixtures';

type ListReadGate = typeof globalThis & {
    heldListReads?: number;
    releaseListRead?: () => void;
};

/**
 * Holds the read of the whole movie list in the main process, so that what
 * the screen shows meanwhile can be looked at for as long as the test needs.
 */
async function holdMovieListRead(app: LaunchedElectronApp): Promise<void> {
    await app.electronApp.evaluate(({ ipcMain }) => {
        type Handler = (...args: unknown[]) => Promise<unknown>;
        const handlers = (
            ipcMain as typeof ipcMain & {
                _invokeHandlers: Map<string, Handler>;
            }
        )._invokeHandlers;
        const original = handlers.get('DB_GET_CONTENT');
        if (!original) throw new Error('DB_GET_CONTENT has no handler');
        const state = globalThis as ListReadGate;
        state.heldListReads = 0;
        const released = new Promise<void>((resolve) => {
            state.releaseListRead = resolve;
        });
        ipcMain.removeHandler('DB_GET_CONTENT');
        ipcMain.handle('DB_GET_CONTENT', async (event, playlistId, type) => {
            if (type === 'movie') {
                state.heldListReads = (state.heldListReads ?? 0) + 1;
                await released;
            }
            return original(event, playlistId, type);
        });
    });
}

async function firstCardTitles(page: Page, count: number): Promise<string[]> {
    return page
        .locator('.category-content-layout mat-card .title')
        .evaluateAll(
            (titles, count) =>
                titles
                    .slice(0, count)
                    .map((title) => (title.textContent ?? '').trim()),
            count
        );
}

test('a saved Xtream movie list shows its first page while the list is still being read', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180000);
    await resetMockServers(request, ['xtream']);
    let app = await launchElectronApp(dataDir);

    try {
        // First visit: import the synthetic catalog and note what the
        // finished list shows.
        await addXtreamPortal(app.mainWindow);
        await waitForXtreamWorkspaceReady(app.mainWindow);
        await app.mainWindow.waitForURL(/\/workspace\/xtreams\/[^/]+\/vod/);
        const subtitle = app.mainWindow.locator('.category-subtitle');
        await expect(subtitle).toHaveText(/\d items?\s*$/);
        const finishedCount = (await subtitle.textContent())?.trim();
        const finishedTitles = await firstCardTitles(app.mainWindow, 6);
        expect(finishedTitles.length).toBeGreaterThan(0);

        // Second visit, from the dashboard, with the list read held.
        app = await restartElectronApp(app, dataDir);
        const page = app.mainWindow;
        await page.waitForURL(/\/workspace\/dashboard/);
        await holdMovieListRead(app);
        await page
            .locator(
                '[data-test-id="dashboard-recent-sources-rail-card"], app-source-row'
            )
            .filter({ hasText: defaultXtreamPortalName })
            .first()
            .click();
        await page.waitForURL(/\/workspace\/xtreams\/[^/]+\/vod/);

        const cards = page.locator('.category-content-layout mat-card');
        await expect(cards.first()).toBeVisible({ timeout: 20000 });
        await expect
            .poll(() =>
                app.electronApp.evaluate(
                    () => (globalThis as ListReadGate).heldListReads ?? 0
                )
            )
            .toBe(1);
        // The same cards, in the same order, before the list is here.
        expect(await firstCardTitles(page, 6)).toEqual(finishedTitles);
        await expect(page.locator('.category-subtitle')).toHaveText(
            'Loading the saved catalog from this device...'
        );
        await expect(page.locator('.grid-skeleton-card')).toHaveCount(0);
        // Longer than the delay after which a waiting section is covered.
        await page.waitForTimeout(900);
        await expect(page.locator('.workspace-loading-overlay')).toHaveCount(0);
        await expect(
            page.locator('app-workspace-context-panel .category-item').first()
        ).toBeVisible();

        await app.electronApp.evaluate(() =>
            (globalThis as ListReadGate).releaseListRead?.()
        );
        await expect(page.locator('.category-subtitle')).toHaveText(
            finishedCount ?? ''
        );
        expect(await firstCardTitles(page, 6)).toEqual(finishedTitles);
        await expect(page.locator('.xtream-route-content')).toHaveAttribute(
            'data-xtream-catalog-ready',
            'true',
            { timeout: 30000 }
        );
    } finally {
        await closeElectronApp(app);
    }
});
