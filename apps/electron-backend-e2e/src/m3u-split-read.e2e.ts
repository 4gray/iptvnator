import type { Page } from '@playwright/test';
import type {
    AppPlaylistSplitRead,
    ElectronBridgeApi,
    Playlist,
} from '@iptvnator/shared/interfaces';
import {
    closeElectronApp,
    expect,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    type LaunchedElectronApp,
    type M3uTestChannel,
    openSources,
    sourceRowByTitle,
    test,
    waitForM3uCatalog,
    writeTemporaryM3uFile,
} from './electron-test-fixtures';

const SOURCE_TITLE = 'split-read-source';
const READ_CHANNEL = 'DB_GET_APP_PLAYLIST';
// Names that must survive the text hand-over: quotes, a backslash, accents,
// a script outside Latin and an astral character.
const CHANNELS: M3uTestChannel[] = [
    {
        groupTitle: 'News',
        name: 'Aurora "One" \\ News',
        tvgId: 'aurora.example',
        url: 'https://streams.example.test/aurora.m3u8',
    },
    {
        groupTitle: 'Sports',
        name: 'Éclair Спорт 体育',
        url: 'https://streams.example.test/eclair.m3u8',
    },
    {
        groupTitle: 'Movies',
        name: 'Cinema 🎬 Three',
        url: 'https://streams.example.test/cinema.m3u8',
    },
];

type ReadLog = typeof globalThis & { __e2ePlaylistReads?: unknown[][] };

/** Records the arguments of every playlist read that reaches the main process. */
async function recordPlaylistReads(app: LaunchedElectronApp): Promise<void> {
    await app.electronApp.evaluate(({ ipcMain }, channel) => {
        type Handler = (...args: unknown[]) => Promise<unknown>;
        const handlers = (
            ipcMain as typeof ipcMain & {
                _invokeHandlers: Map<string, Handler>;
            }
        )._invokeHandlers;
        const original = handlers.get(channel);
        if (!original) throw new Error(`${channel} has no handler`);
        const reads: unknown[][] = [];
        (globalThis as ReadLog).__e2ePlaylistReads = reads;
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, (event, ...args) => {
            reads.push(args);
            return original(event, ...args);
        });
    }, READ_CHANNEL);
}

const recordedReads = (app: LaunchedElectronApp) =>
    app.electronApp.evaluate(
        () => (globalThis as ReadLog).__e2ePlaylistReads ?? []
    );

/**
 * Reads the open playlist whole and in two parts through the real bridge,
 * joins the parts the way the app does and compares both in the page.
 */
async function readBothWays(page: Page) {
    return page.evaluate(async () => {
        const playlistId = location.pathname.match(
            /\/workspace\/playlists\/([^/]+)/
        )?.[1];
        if (!playlistId) throw new Error('M3U playlist route is missing');
        const api = (window as unknown as { electron: ElectronBridgeApi })
            .electron;
        const whole = await api.dbGetAppPlaylist(playlistId);
        const parts = await (
            api.dbGetAppPlaylist as unknown as (
                id: string,
                operationId: undefined,
                options: { split: true }
            ) => Promise<AppPlaylistSplitRead | null>
        )(playlistId, undefined, { split: true });
        if (!whole || !parts) throw new Error('The playlist was not read');
        const target = parts.playlist.playlist as unknown as {
            items: unknown[];
        };
        const placeholderLength = target.items.length;
        const documentIsText = typeof parts.document === 'string';
        target.items = (
            JSON.parse(parts.document ?? 'null') as {
                playlist: { items: unknown[] };
            }
        ).playlist.items;
        return {
            channelCount: parts.channels,
            channelNames: (
                (whole as Playlist).playlist as unknown as {
                    items: { name: string }[];
                }
            ).items.map((item) => item.name),
            documentIsText,
            enabled: api.splitPlaylistReadEnabled,
            placeholderLength,
            playlistId,
            sameAsWhole:
                JSON.stringify(parts.playlist) === JSON.stringify(whole),
        };
    });
}

async function importAndReopen(
    app: LaunchedElectronApp,
    dataDir: string
): Promise<void> {
    const filePath = writeTemporaryM3uFile(
        dataDir,
        `${SOURCE_TITLE}.m3u`,
        CHANNELS
    );
    await importM3uPlaylistFromNativeDialog(app, filePath);
    await waitForM3uCatalog(app.mainWindow);
    await recordPlaylistReads(app);
    await openSources(app.mainWindow);
    await sourceRowByTitle(app.mainWindow, SOURCE_TITLE).first().click();
    await waitForM3uCatalog(app.mainWindow);
    await expect(app.mainWindow.getByTestId('channel-item')).toHaveCount(
        CHANNELS.length
    );
}

test.describe('M3U playlist read in two parts', () => {
    test('opens a source through the two-part read and gets the same playlist', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);
        try {
            await importAndReopen(app, dataDir);
            for (const channel of CHANNELS) {
                await expect(
                    app.mainWindow
                        .getByTestId('channel-item')
                        .filter({ hasText: channel.name })
                ).toHaveCount(1);
            }

            const result = await readBothWays(app.mainWindow);

            expect(result).toMatchObject({
                channelCount: CHANNELS.length,
                channelNames: CHANNELS.map((channel) => channel.name),
                documentIsText: true,
                enabled: true,
                placeholderLength: 0,
                sameAsWhole: true,
            });
            // The app's own open asked for the two parts.
            expect((await recordedReads(app))[0]).toEqual([
                result.playlistId,
                { split: true },
            ]);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('reads the playlist whole with the kill switch set', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir, {
            env: { IPTVNATOR_DISABLE_PLAYLIST_SPLIT_READ: '1' },
        });
        try {
            await importAndReopen(app, dataDir);

            const result = await readBothWays(app.mainWindow);

            expect(result.enabled).toBe(false);
            expect(result.sameAsWhole).toBe(true);
            expect((await recordedReads(app))[0]).toEqual([result.playlistId]);
        } finally {
            await closeElectronApp(app);
        }
    });
});
