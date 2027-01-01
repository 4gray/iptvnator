import type { Page } from '@playwright/test';
import {
    closeElectronApp,
    expect,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    openGlobalFavorites,
    openSources,
    restartElectronApp,
    test,
    waitForM3uCatalog,
    writeTemporaryM3uFile,
    type LaunchedElectronApp,
} from './electron-test-fixtures';

const url = (name: string) => `https://streams.example.test/${name}.m3u8`;
const READS = ['DB_GET_APP_PLAYLIST', 'DB_GET_M3U_FAVORITES_DOCUMENT'];

type ReadLog = typeof globalThis & { __e2eFavoriteReads?: string[] };

/** Records which playlist reads reach the main process. */
async function recordReads(app: LaunchedElectronApp): Promise<void> {
    await app.electronApp.evaluate(({ ipcMain }, channels) => {
        type Handler = (...args: unknown[]) => Promise<unknown>;
        const handlers = (
            ipcMain as typeof ipcMain & {
                _invokeHandlers: Map<string, Handler>;
            }
        )._invokeHandlers;
        const reads: string[] = [];
        (globalThis as ReadLog).__e2eFavoriteReads = reads;
        for (const channel of channels) {
            const original = handlers.get(channel);
            if (!original) throw new Error(`${channel} has no handler`);
            ipcMain.removeHandler(channel);
            ipcMain.handle(channel, (...args) => {
                reads.push(channel);
                return original(...args);
            });
        }
    }, READS);
}

/** Opens Favorites from another page: its row names and the reads it took. */
async function openFavorites(app: LaunchedElectronApp) {
    const page = app.mainWindow;
    await openSources(page);
    await app.electronApp.evaluate(() => {
        (globalThis as ReadLog).__e2eFavoriteReads?.splice(0);
    });
    await openGlobalFavorites(page);
    const names = page.getByTestId('channel-item').locator('.channel-name');
    await expect(names).toHaveCount(3);
    return {
        names: (await names.allInnerTexts()).map((name) => name.trim()),
        reads: await app.electronApp.evaluate(
            () => (globalThis as ReadLog).__e2eFavoriteReads
        ),
    };
}

/** Favorites by URL and by id, one of them no longer in the playlist. */
const saveFavorites = (page: Page, urls: string[], idOf: string) =>
    page.evaluate(
        async ([stored, byId]) => {
            const [{ _id }] = await window.electron.dbGetAppPlaylistMetas();
            const playlist = await window.electron.dbGetAppPlaylist(
                _id as string
            );
            if (!playlist) throw new Error('The playlist was not stored');
            const { items } = playlist.playlist as unknown as {
                items: { id: string; name: string }[];
            };
            const channel = items.find(({ name }) => name === byId);
            if (!channel) throw new Error('The channel was not stored');
            await window.electron.dbUpsertAppPlaylist({
                ...playlist,
                favorites: [...stored, channel.id],
            });
        },
        [urls, idOf] as const
    );

test('@m3u @electron shows M3U favorites without reading the whole playlist', async ({
    dataDir,
}) => {
    const filePath = writeTemporaryM3uFile(dataDir, 'favorites-read.m3u', [
        { groupTitle: 'Synthetic', name: 'Twice, first', url: url('twice') },
        { groupTitle: 'Synthetic', name: 'Not a favorite', url: url('other') },
        { groupTitle: 'Synthetic', name: 'By id', url: url('by-id') },
        { groupTitle: 'Synthetic', name: 'By URL', url: url('by-url') },
        { groupTitle: 'Synthetic', name: 'Twice, last', url: url('twice') },
    ]);
    let app = await launchElectronApp(dataDir);
    try {
        await importM3uPlaylistFromNativeDialog(app, filePath);
        await waitForM3uCatalog(app.mainWindow);
        await saveFavorites(
            app.mainWindow,
            [url('by-url'), url('gone'), url('twice')],
            'By id'
        );
        app = await restartElectronApp(app, dataDir);
        await recordReads(app);

        const short = await openFavorites(app);
        expect(short.names).toEqual(['By URL', 'Twice, last', 'By id']);
        expect(short.reads).toEqual(['DB_GET_M3U_FAVORITES_DOCUMENT']);

        await app.mainWindow.evaluate(() =>
            localStorage.setItem('iptvnator.m3uFavoritesRead', 'off')
        );
        const whole = await openFavorites(app);
        expect(whole.names).toEqual(short.names);
        expect(whole.reads).toEqual(['DB_GET_APP_PLAYLIST']);
    } finally {
        await closeElectronApp(app);
    }
});
