import type { Page } from '@playwright/test';
import type {
    AppPlaylistTextWrite,
    AppPlaylistWriteResult,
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
    test,
    waitForM3uCatalog,
    writeTemporaryM3uFile,
} from './electron-test-fixtures';

const SOURCE_TITLE = 'text-write-source';
const WRITE_CHANNEL = 'DB_UPSERT_APP_PLAYLIST';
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

interface RecordedSave {
    channels: unknown;
    documentIsText: boolean;
    keys: string[];
}
type SaveLog = typeof globalThis & { __e2ePlaylistSaves?: RecordedSave[] };

/** Records the shape of every playlist save that reaches the main process. */
async function recordPlaylistSaves(app: LaunchedElectronApp): Promise<void> {
    await app.electronApp.evaluate(({ ipcMain }, channel) => {
        type Handler = (...args: unknown[]) => Promise<unknown>;
        const handlers = (
            ipcMain as typeof ipcMain & {
                _invokeHandlers: Map<string, Handler>;
            }
        )._invokeHandlers;
        const original = handlers.get(channel);
        if (!original) throw new Error(`${channel} has no handler`);
        const saves: RecordedSave[] = [];
        (globalThis as SaveLog).__e2ePlaylistSaves = saves;
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, (event, ...args) => {
            const payload = args[0] as Record<string, unknown>;
            saves.push({
                channels: payload['channels'],
                documentIsText: typeof payload['document'] === 'string',
                keys: Object.keys(payload).sort(),
            });
            return original(event, ...args);
        });
    }, WRITE_CHANNEL);
}

const recordedSaves = (app: LaunchedElectronApp) =>
    app.electronApp.evaluate(
        () => (globalThis as SaveLog).__e2ePlaylistSaves ?? []
    );

/**
 * Saves the open playlist again through the real bridge, as text and as an
 * object, and compares what the database hands back after each.
 */
async function saveBothWays(page: Page) {
    return page.evaluate(async () => {
        const playlistId = location.pathname.match(
            /\/workspace\/playlists\/([^/]+)/
        )?.[1];
        if (!playlistId) throw new Error('M3U playlist route is missing');
        const api = (window as unknown as { electron: ElectronBridgeApi })
            .electron;
        const saveText = api.dbUpsertAppPlaylist as unknown as (
            write: AppPlaylistTextWrite
        ) => Promise<AppPlaylistWriteResult>;
        const read = async () =>
            JSON.stringify(await api.dbGetAppPlaylist(playlistId));
        const imported = await api.dbGetAppPlaylist(playlistId);
        if (!imported) throw new Error('The playlist was not stored');
        const items = (
            (imported as Playlist).playlist as unknown as {
                items: { name: string }[];
            }
        ).items;
        const renamed = { ...imported, title: 'Renamed as text' } as Playlist;

        const textAnswer = await saveText({
            _id: playlistId,
            document: JSON.stringify(renamed),
            channels: items.length,
        });
        const afterText = await read();
        const objectAnswer = await api.dbUpsertAppPlaylist(renamed);
        const afterObject = await read();
        // A text that is not this playlist is refused and changes nothing.
        const refused = await saveText({
            _id: playlistId,
            document: JSON.stringify({ ...renamed, _id: 'another-list' }),
            channels: items.length,
        });
        return {
            afterRefused: (await read()) === afterObject,
            channelNames: items.map((item) => item.name),
            enabled: api.textPlaylistWriteEnabled,
            objectAnswer,
            refused,
            sameStored: afterText === afterObject,
            storedTitle: (JSON.parse(afterText) as Playlist).title,
            textAnswer,
        };
    });
}

async function importSource(
    app: LaunchedElectronApp,
    dataDir: string
): Promise<void> {
    await recordPlaylistSaves(app);
    const filePath = writeTemporaryM3uFile(
        dataDir,
        `${SOURCE_TITLE}.m3u`,
        CHANNELS
    );
    await importM3uPlaylistFromNativeDialog(app, filePath);
    await waitForM3uCatalog(app.mainWindow);
    await expect(app.mainWindow.getByTestId('channel-item')).toHaveCount(
        CHANNELS.length
    );
}

test.describe('M3U playlist saved as text', () => {
    test('imports a source through the text save and stores the same playlist', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);
        try {
            await importSource(app, dataDir);
            for (const channel of CHANNELS) {
                await expect(
                    app.mainWindow
                        .getByTestId('channel-item')
                        .filter({ hasText: channel.name })
                ).toHaveCount(1);
            }
            // The app's own import handed the playlist over as text.
            expect((await recordedSaves(app))[0]).toEqual({
                channels: CHANNELS.length,
                documentIsText: true,
                keys: ['_id', 'channels', 'document'],
            });

            const result = await saveBothWays(app.mainWindow);

            expect(result).toEqual({
                afterRefused: true,
                channelNames: CHANNELS.map((channel) => channel.name),
                enabled: true,
                objectAnswer: { success: true },
                refused: { success: false, textRejected: true },
                sameStored: true,
                storedTitle: 'Renamed as text',
                textAnswer: { success: true },
            });
        } finally {
            await closeElectronApp(app);
        }
    });

    test('saves the playlist as an object with the kill switch set', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir, {
            env: { IPTVNATOR_DISABLE_PLAYLIST_TEXT_WRITE: '1' },
        });
        try {
            await importSource(app, dataDir);

            const [save] = await recordedSaves(app);
            expect(save.documentIsText).toBe(false);
            expect(save.keys).toEqual(
                expect.arrayContaining(['_id', 'playlist', 'title'])
            );
            const result = await saveBothWays(app.mainWindow);
            expect(result.enabled).toBe(false);
            expect(result.sameStored).toBe(true);
        } finally {
            await closeElectronApp(app);
        }
    });
});
