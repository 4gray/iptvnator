import type { Page } from '@playwright/test';
import {
    channelItemByTitle,
    closeElectronApp,
    expect,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    openGlobalFavorites,
    openSources,
    refreshSource,
    restartElectronApp,
    switchUnifiedCollectionScope,
    test,
    waitForM3uCatalog,
    writeTemporaryM3uFile,
    type LaunchedElectronApp,
} from './electron-test-fixtures';

const URLS = [
    'https://streams.example.test/start-one.m3u8',
    'https://streams.example.test/start-two.m3u8',
];
const READ_CHANNEL = 'DB_GET_APP_PLAYLIST';

type ReadCount = typeof globalThis & { __e2ePlaylistReadCount?: number };

/** Counts the whole-playlist reads that reach the main process. */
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

/** The date of the last saved refresh; the source list saves after it reports. */
const storedUpdateDate = (page: Page) =>
    page.evaluate(
        async () =>
            (await window.electron.dbGetAppPlaylistMetas())[0].updateDate ?? 0
    );

/** Clicks the row and waits until its stream is requested. */
async function startChannel(
    page: Page,
    name: string,
    url: string
): Promise<void> {
    const requested = page.waitForRequest(url);
    await channelItemByTitle(page, name).locator('.channel-content').click();
    await requested;
}

test('@m3u @electron starts a favorite M3U channel without reading its playlist again', async ({
    dataDir,
}) => {
    const filePath = writeTemporaryM3uFile(dataDir, 'channel-start.m3u', [
        { groupTitle: 'Synthetic', name: 'Start one', url: URLS[0] },
        { groupTitle: 'Synthetic', name: 'Start two', url: URLS[1] },
    ]);
    let app = await launchElectronApp(dataDir);
    try {
        await importM3uPlaylistFromNativeDialog(app, filePath);
        await waitForM3uCatalog(app.mainWindow);
        await app.mainWindow.evaluate(async (favorites) => {
            const [meta] = await window.electron.dbGetAppPlaylistMetas();
            const stored = await window.electron.dbGetAppPlaylist(meta._id);
            if (!stored) throw new Error('The playlist was not stored');
            await window.electron.dbUpsertAppPlaylist({ ...stored, favorites });
        }, URLS);
        app = await restartElectronApp(app, dataDir);
        const page = app.mainWindow;
        await page.route('https://streams.example.test/**', (route) =>
            route.abort()
        );

        await openGlobalFavorites(page);
        await switchUnifiedCollectionScope(page, 'All sources');
        await expect(channelItemByTitle(page, 'Start two')).toBeVisible();
        await countPlaylistReads(app);

        await startChannel(page, 'Start one', URLS[0]);
        expect(await playlistReads(app)).toBe(0);

        await page.evaluate(() =>
            localStorage.setItem('iptvnator.m3uRowSource', 'off')
        );
        await startChannel(page, 'Start two', URLS[1]);
        expect(await playlistReads(app)).toBe(1);
        await page.evaluate(() =>
            localStorage.removeItem('iptvnator.m3uRowSource')
        );

        // A refresh leaves the store with the date the playlist was saved
        // with, so rows built from the new channels are current again.
        await openSources(page);
        await refreshSource(page, 'channel-start');
        await expect.poll(() => storedUpdateDate(page)).toBeGreaterThan(0);
        await openGlobalFavorites(page);
        await expect(channelItemByTitle(page, 'Start two')).toBeVisible();
        const readsBeforeStart = await playlistReads(app);
        expect(readsBeforeStart).toBeGreaterThan(1);
        await startChannel(page, 'Start two', URLS[1]);
        expect(await playlistReads(app)).toBe(readsBeforeStart);
    } finally {
        await closeElectronApp(app);
    }
});
