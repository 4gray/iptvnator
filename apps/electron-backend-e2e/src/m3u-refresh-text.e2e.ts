import {
    closeElectronApp,
    createMutableTextServer,
    expect,
    importM3uPlaylistFromUrl,
    launchElectronApp,
    type LaunchedElectronApp,
    openSources,
    refreshSource,
    sourceRowByTitle,
    test,
    waitForM3uCatalog,
} from './electron-test-fixtures';

const SOURCE = 'refresh-text-source.m3u';
const REFRESH_CHANNEL = 'PLAYLIST:REFRESH';
// Quotes, a backslash, accents, a script outside Latin and an emoji.
const REFRESHED_NAME = 'Éclair "Two" \\ Спорт 体育 🎬';

interface RecordedRefresh {
    asked: unknown;
    keys: string[];
}
type RefreshLog = typeof globalThis & { __e2eRefreshes?: RecordedRefresh[] };

const m3u = (name: string) =>
    `#EXTM3U\n#EXTINF:-1 group-title="News",${name}\nhttps://streams.example.test/1.m3u8\n`;

/** Records what each refresh asked for and the shape of its answer. */
async function recordRefreshes(app: LaunchedElectronApp): Promise<void> {
    await app.electronApp.evaluate(({ ipcMain }, channel) => {
        type Handler = (...args: unknown[]) => Promise<unknown>;
        const original = (
            ipcMain as typeof ipcMain & {
                _invokeHandlers: Map<string, Handler>;
            }
        )._invokeHandlers.get(channel);
        if (!original) throw new Error(`${channel} has no handler`);
        const refreshes: RecordedRefresh[] = [];
        (globalThis as RefreshLog).__e2eRefreshes = refreshes;
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, async (event, payload) => {
            const result = await original(event, payload);
            refreshes.push({
                asked: payload.textResult,
                keys: Object.keys(result as object),
            });
            return result;
        });
    }, REFRESH_CHANNEL);
}

test.describe('M3U playlist refreshed as text', () => {
    for (const { form, env } of [
        { form: 'text', env: undefined },
        {
            form: 'an object with the kill switch set',
            env: { IPTVNATOR_DISABLE_PLAYLIST_TEXT_REFRESH: '1' },
        },
    ]) {
        test(`shows the new channels handed over as ${form}`, async ({
            dataDir,
        }) => {
            const server = await createMutableTextServer(m3u('Before'), {
                resourcePath: `/${SOURCE}`,
            });
            const app = await launchElectronApp(dataDir, { env });
            try {
                const page = app.mainWindow;
                await recordRefreshes(app);
                await importM3uPlaylistFromUrl(page, server.resourceUrl);
                await openSources(page);

                server.setBody(m3u(REFRESHED_NAME));
                await refreshSource(page, SOURCE);
                await sourceRowByTitle(page, SOURCE)
                    .first()
                    .getByRole('button', { name: SOURCE, exact: true })
                    .click();
                await waitForM3uCatalog(page);

                await expect(
                    page
                        .getByTestId('channel-item')
                        .filter({ hasText: REFRESHED_NAME })
                ).toHaveCount(1);
                const refreshes = await app.electronApp.evaluate(
                    () => (globalThis as RefreshLog).__e2eRefreshes ?? []
                );
                expect(refreshes).toHaveLength(1);
                if (env) {
                    expect(refreshes[0].asked).toBeUndefined();
                    expect(refreshes[0].keys).toContain('playlist');
                } else {
                    expect(refreshes[0]).toEqual({
                        asked: true,
                        keys: ['document'],
                    });
                }
            } finally {
                await closeElectronApp(app);
                await server.close();
            }
        });
    }
});
