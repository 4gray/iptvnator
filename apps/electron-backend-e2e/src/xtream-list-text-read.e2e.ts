import type { Page } from '@playwright/test';
import type { ElectronBridgeApi } from '@iptvnator/shared/interfaces';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    type LaunchedElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

const READ_CHANNEL = 'DB_GET_CONTENT';
const TYPES = ['movie', 'series', 'live'] as const;

type ReadLog = typeof globalThis & { __e2eListReads?: unknown[][] };

/** Records the arguments of every list read that reaches the main process. */
async function recordListReads(app: LaunchedElectronApp): Promise<void> {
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
        (globalThis as ReadLog).__e2eListReads = reads;
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, (event, ...args) => {
            reads.push(args);
            return original(event, ...args);
        });
    }, READ_CHANNEL);
}

const recordedReads = (app: LaunchedElectronApp) =>
    app.electronApp.evaluate(
        () => (globalThis as ReadLog).__e2eListReads ?? []
    );

/**
 * Reads every list of the open source as rows and as text through the real
 * bridge and compares the two in the page.
 */
async function readBothWays(page: Page) {
    return page.evaluate(async (types) => {
        const playlistId = location.pathname.match(
            /\/workspace\/xtreams\/([^/]+)/
        )?.[1];
        if (!playlistId) throw new Error('Xtream route is missing');
        const api = (window as unknown as { electron: ElectronBridgeApi })
            .electron;
        const lists: Record<
            string,
            { rows: number; counted: number; isText: boolean; same: boolean }
        > = {};
        for (const type of types) {
            const rows = await api.dbGetContent(playlistId, type);
            const answer = await api.dbGetContent(playlistId, type, {
                text: true,
            });
            if (Array.isArray(answer)) {
                throw new Error(`The ${type} list came back as rows`);
            }
            const isText = typeof answer.rowsText === 'string';
            lists[type] = {
                rows: rows.length,
                counted: answer.count,
                isText,
                same:
                    isText &&
                    JSON.stringify(JSON.parse(answer.rowsText)) ===
                        JSON.stringify(rows),
            };
        }
        return {
            enabled: api.xtreamContentTextReadEnabled,
            lists,
            playlistId,
        };
    }, TYPES);
}

async function importMockPortal(app: LaunchedElectronApp): Promise<void> {
    await recordListReads(app);
    await addXtreamPortal(app.mainWindow);
    await waitForXtreamWorkspaceReady(app.mainWindow);
    await app.mainWindow.waitForURL(/\/workspace\/xtreams\/[^/]+\/vod/);
    await expect(app.mainWindow.locator('.category-subtitle')).toHaveText(
        /\d items?\s*$/
    );
    await expect(
        app.mainWindow.locator('.category-content-layout mat-card').first()
    ).toBeVisible();
}

test.describe('full Xtream list read as text', () => {
    test('opens a source through the text read and gets the same rows', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        try {
            await importMockPortal(app);

            const result = await readBothWays(app.mainWindow);

            expect(result.enabled).toBe(true);
            for (const type of TYPES) {
                const list = result.lists[type];
                expect(list.rows, type).toBeGreaterThan(0);
                expect(list, type).toEqual({
                    rows: list.rows,
                    counted: list.rows,
                    isText: true,
                    same: true,
                });
            }
            // Every list read of the app itself asked for text.
            const appReads = (await recordedReads(app)).slice(
                0,
                -2 * TYPES.length
            );
            expect(appReads.length).toBeGreaterThan(0);
            for (const read of appReads) {
                expect(read).toEqual([
                    result.playlistId,
                    expect.stringMatching(/^(movie|series|live)$/),
                    { text: true },
                ]);
            }
        } finally {
            await closeElectronApp(app);
        }
    });

    test('reads the rows as objects with the kill switch set', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir, {
            env: { IPTVNATOR_DISABLE_XTREAM_LIST_TEXT_READ: '1' },
        });
        try {
            await importMockPortal(app);

            const result = await readBothWays(app.mainWindow);

            expect(result.enabled).toBe(false);
            const appReads = (await recordedReads(app)).slice(
                0,
                -2 * TYPES.length
            );
            expect(appReads.length).toBeGreaterThan(0);
            for (const read of appReads) {
                expect(read).toHaveLength(2);
            }
        } finally {
            await closeElectronApp(app);
        }
    });
});
