import type { Page } from '@playwright/test';
import {
    addStalkerPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSources,
    resetMockServers,
    stalkerMockServer,
    test,
    waitForStalkerCatalog,
} from './electron-test-fixtures';

/**
 * A reseller panel saved before discovery understood its empty token-less
 * answers keeps a token-free ("simple") row. Every catalog request then gets
 * an empty body, which used to be no repair trigger: categories never loaded
 * and the source stayed "Not responding" after the update. Opening the
 * catalog must now repair the row to the token mode and recover both.
 */
const RESELLER_MAC = '00:1A:79:00:00:0C';

async function readPortalMode(page: Page): Promise<boolean | undefined> {
    return page.evaluate(async () => {
        const [meta] = await window.electron.dbGetAppPlaylistMetas();
        const playlist = await window.electron.dbGetAppPlaylist(meta._id);
        return playlist?.isFullStalkerPortal;
    });
}

test('@electron @stalker a reseller panel saved as token-free repairs itself and responds again', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['stalker']);

    let app = await launchElectronApp(dataDir);
    try {
        await addStalkerPortal(app.mainWindow, {
            macAddress: RESELLER_MAC,
            portalUrl: `${stalkerMockServer}/c/`,
        });
        await waitForStalkerCatalog(app.mainWindow);
        // Turn the row into the shape an older release persisted.
        await app.mainWindow.evaluate(async () => {
            const [meta] = await window.electron.dbGetAppPlaylistMetas();
            const playlist = await window.electron.dbGetAppPlaylist(meta._id);
            if (!playlist) throw new Error('The portal row is missing.');
            await window.electron.dbUpsertAppPlaylist({
                ...playlist,
                isFullStalkerPortal: false,
            });
        });
        expect(await readPortalMode(app.mainWindow)).toBe(false);
    } finally {
        await closeElectronApp(app);
    }

    app = await launchElectronApp(dataDir);
    try {
        await app.mainWindow
            .getByRole('link', { name: /live|itv/i })
            .first()
            .click();
        await app.mainWindow.waitForURL(/stalker.*itv/);
        await expect(
            app.mainWindow.locator('.category-item').first()
        ).toBeVisible({ timeout: 30_000 });
        await expect.poll(() => readPortalMode(app.mainWindow)).toBe(true);

        await openSources(app.mainWindow);
        await expect(
            app.mainWindow.locator('app-workspace-sources app-source-row')
        ).not.toContainText(/not responding/i, { timeout: 30_000 });
        await expect(
            app.mainWindow.locator(
                '[data-filter="status-ok"] .side-list__row-count'
            )
        ).toHaveText('1', { timeout: 30_000 });
    } finally {
        await closeElectronApp(app);
    }
});

test('@electron @stalker a reseller panel that needs a token still responds after a restart', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['stalker']);

    let app = await launchElectronApp(dataDir);
    try {
        await addStalkerPortal(app.mainWindow, {
            macAddress: RESELLER_MAC,
            portalUrl: `${stalkerMockServer}/c/`,
        });
        await waitForStalkerCatalog(app.mainWindow);
        expect(await readPortalMode(app.mainWindow)).toBe(true);
    } finally {
        await closeElectronApp(app);
    }

    // After a restart the inventory comes from the lightweight metadata,
    // which used to drop the payload-only token mode of a `portal.php` row.
    app = await launchElectronApp(dataDir);
    try {
        await openSources(app.mainWindow);
        await expect(
            app.mainWindow.locator(
                '[data-filter="status-ok"] .side-list__row-count'
            )
        ).toHaveText('1', { timeout: 30_000 });
        await expect(
            app.mainWindow.locator('app-workspace-sources app-source-row')
        ).not.toContainText(/not responding/i);
    } finally {
        await closeElectronApp(app);
    }
});
