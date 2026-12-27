import type { Page } from '@playwright/test';
import { toggleFavoriteForChannel } from './dashboard-e2e-flows';
import {
    closeElectronApp,
    expect,
    goToDashboard,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    type LaunchedElectronApp,
    openSources,
    sourceRowByTitle,
    test,
    waitForM3uCatalog,
    writeTemporaryM3uFile,
} from './electron-test-fixtures';

const SOURCE_TITLE = 'route-session-source';
const READ_CHANNEL = 'DB_GET_APP_PLAYLIST';
const FAVORITE = 'Aurora News';

type ReadCount = typeof globalThis & { __e2ePlaylistReadCount?: number };

/** Counts the whole-playlist reads that reach the main process from now on. */
async function countPlaylistReads(app: LaunchedElectronApp): Promise<void> {
    await app.electronApp.evaluate(({ ipcMain }, channel) => {
        type Handler = (...args: unknown[]) => Promise<unknown>;
        const original = (
            ipcMain as typeof ipcMain & {
                _invokeHandlers: Map<string, Handler>;
            }
        )._invokeHandlers.get(channel);
        if (!original) throw new Error(`${channel} has no handler`);
        const scope = globalThis as ReadCount;
        scope.__e2ePlaylistReadCount = 0;
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, (...args) => {
            scope.__e2ePlaylistReadCount =
                (scope.__e2ePlaylistReadCount ?? 0) + 1;
            return original(...args);
        });
    }, READ_CHANNEL);
}

const playlistReads = (app: LaunchedElectronApp) =>
    app.electronApp.evaluate(
        () => (globalThis as ReadCount).__e2ePlaylistReadCount
    );

async function openSourceFromList(page: Page): Promise<void> {
    await openSources(page);
    await sourceRowByTitle(page, SOURCE_TITLE).first().click();
    await waitForM3uCatalog(page);
}

test('@m3u @electron reads the playlist once when a source opens after a dashboard favorite', async ({
    dataDir,
}) => {
    const filePath = writeTemporaryM3uFile(dataDir, `${SOURCE_TITLE}.m3u`, [
        {
            groupTitle: 'News',
            name: FAVORITE,
            url: 'https://streams.example.test/aurora.m3u8',
        },
        {
            groupTitle: 'Sports',
            name: 'Harbour Sports',
            url: 'https://streams.example.test/harbour.m3u8',
        },
    ]);
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await page.route('https://streams.example.test/**', (route) =>
            route.abort()
        );
        await importM3uPlaylistFromNativeDialog(app, filePath);
        await waitForM3uCatalog(page);
        await toggleFavoriteForChannel(page, FAVORITE);

        // The card opens the favorites route of the playlist, a sibling of
        // the channel list route visited above.
        await goToDashboard(page);
        await page
            .getByTestId('dashboard-live-favorites-rail-card')
            .filter({ hasText: FAVORITE })
            .first()
            .click();
        await page.waitForURL(/\/workspace\/playlists\/[^/]+\/favorites/);
        await expect(
            page.getByTestId('channel-item').filter({ hasText: FAVORITE })
        ).toBeVisible();

        await openSources(page);
        await countPlaylistReads(app);
        await sourceRowByTitle(page, SOURCE_TITLE).first().click();
        await waitForM3uCatalog(page);
        // A second session asks in the same navigation as the first one, so
        // its read has arrived by the time the list is on screen.
        expect(await playlistReads(app)).toBe(1);

        await openSourceFromList(page);
        expect(await playlistReads(app)).toBe(2);
    } finally {
        await closeElectronApp(app);
    }
});
