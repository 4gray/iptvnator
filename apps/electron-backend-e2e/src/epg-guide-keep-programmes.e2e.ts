import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import type { ElectronBridgeApi } from '@iptvnator/shared/interfaces';
import {
    buildM3uContent,
    channelItemByTitle,
    closeElectronApp,
    createMutableTextServer,
    expect,
    importM3uPlaylistFromUrl,
    launchElectronApp,
    type LaunchedElectronApp,
    openWorkspaceSection,
    test,
} from './electron-test-fixtures';

const COVERAGE = 'EPG_GET_PROGRAM_COVERAGE';
const PROGRAMMES = 'EPG_GET_PROGRAMS_FOR_CHANNELS';
const HISTORY_WRITE = 'DB_TOUCH_M3U_HISTORY';
const CHANNELS = ['Alpha', 'Beta', 'Gamma'];

const CLIP = readFileSync(
    join(__dirname, '../../xtream-mock-server/src/fixtures/live.mpegts')
);
const STREAM = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-TARGETDURATION:6',
    '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXTINF:6,',
    'https://streams.example.test/clip.ts',
].join('\n');

type CallLog = typeof globalThis & { __e2eGuideCalls?: string[] };

const tvgId = (name: string) => `${name.toLowerCase()}.example`;

function xmltv(title: string): string {
    const stamp = (offsetMinutes: number) =>
        new Date(Date.now() + offsetMinutes * 60_000)
            .toISOString()
            .replace(/[-:T]/g, '')
            .slice(0, 14);
    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<tv>',
        ...CHANNELS.map(
            (name) =>
                `<channel id="${tvgId(name)}"><display-name>${name}</display-name></channel>`
        ),
        ...CHANNELS.map(
            (name) =>
                `<programme start="${stamp(-15)} +0000" stop="${stamp(45)} +0000" channel="${tvgId(name)}"><title>${title} ${name}</title></programme>`
        ),
        '</tv>',
    ].join('\n');
}

/** A recorded play needs a stream that really plays. */
async function routePlayableStreams(page: Page): Promise<void> {
    await page.route('https://streams.example.test/**', (route) =>
        route.request().url().endsWith('.m3u8')
            ? route.fulfill({
                  contentType: 'application/vnd.apple.mpegurl',
                  body: STREAM,
              })
            : route.fulfill({ contentType: 'video/mp2t', body: CLIP })
    );
}

/** Logs every guide read and history write once the main process answered. */
async function recordCalls(app: LaunchedElectronApp): Promise<void> {
    await app.electronApp.evaluate(
        ({ ipcMain }, names) => {
            type Handler = (...args: unknown[]) => Promise<unknown>;
            const handlers = (
                ipcMain as typeof ipcMain & {
                    _invokeHandlers: Map<string, Handler>;
                }
            )._invokeHandlers;
            const calls: string[] = [];
            (globalThis as CallLog).__e2eGuideCalls = calls;
            for (const name of names) {
                const original = handlers.get(name);
                if (!original) throw new Error(`${name} has no handler`);
                ipcMain.removeHandler(name);
                ipcMain.handle(name, async (event, ...args) => {
                    const result = await original(event, ...args);
                    calls.push(name);
                    return result;
                });
            }
        },
        [COVERAGE, PROGRAMMES, HISTORY_WRITE]
    );
}

const recordedCalls = (app: LaunchedElectronApp) =>
    app.electronApp.evaluate(
        () => (globalThis as CallLog).__e2eGuideCalls ?? []
    );

const clearCalls = (app: LaunchedElectronApp) =>
    app.electronApp.evaluate(() => {
        (globalThis as CallLog).__e2eGuideCalls?.splice(0);
    });

test('@epg @electron keeps the open guide loaded across channel switches and shows a new import by itself', async ({
    dataDir,
}) => {
    test.setTimeout(120000);
    const epgServer = await createMutableTextServer(xmltv('First'), {
        contentType: 'application/xml; charset=utf-8',
        resourcePath: '/guide.xml',
    });
    const playlistServer = await createMutableTextServer(
        buildM3uContent(
            CHANNELS.map((name) => ({
                name,
                tvgId: tvgId(name),
                url: `https://streams.example.test/${name}.m3u8`,
            }))
        ).replace('#EXTM3U', `#EXTM3U x-tvg-url="${epgServer.resourceUrl}"`),
        {
            contentType: 'application/x-mpegurl; charset=utf-8',
            resourcePath: '/playlist.m3u',
        }
    );
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;

    try {
        await app.electronApp.evaluate(({ BrowserWindow }) => {
            BrowserWindow.getAllWindows()[0].setSize(1600, 1000);
        });
        await routePlayableStreams(page);
        await importM3uPlaylistFromUrl(page, playlistServer.resourceUrl);
        await expect(
            page.locator('.epg-progress-panel .import-item.status-complete')
        ).toHaveCount(1, { timeout: 30000 });
        await recordCalls(app);

        await openWorkspaceSection(page, 'All channels');
        for (const name of ['Alpha', 'Beta']) {
            const item = channelItemByTitle(page, name);
            await item.hover();
            await item.locator('.favorite-button').click();
        }
        await channelItemByTitle(page, 'Alpha').click();
        await expect
            .poll(() => recordedCalls(app), { timeout: 20000 })
            .toContain(HISTORY_WRITE);

        await page.locator('.epg-timeline__guide').click();
        const guide = page.locator('app-epg-guide');
        const row = (name: string) =>
            guide.locator('app-epg-guide-row').filter({
                has: page.locator('.epg-guide-row__name b', { hasText: name }),
            });
        const programme = (name: string) =>
            row(name).locator('.epg-guide-row__block.is-now');

        /** Switches from the guide and returns the reads until the play is recorded. */
        const readsOfSwitch = async (name: string) => {
            await clearCalls(app);
            await row(name).locator('.epg-guide-row__channel').click();
            await expect(row(name)).toHaveClass(/is-active/);
            await expect
                .poll(() => recordedCalls(app), { timeout: 20000 })
                .toContain(HISTORY_WRITE);
            // A reload starts within 200 ms of the write's answer.
            await page.waitForTimeout(1000);
            return (await recordedCalls(app)).filter(
                (call) => call !== HISTORY_WRITE
            );
        };

        await expect(programme('Gamma')).toContainText('First Gamma', {
            timeout: 20000,
        });
        // An import's refresh may still be on its 2 s delay.
        await page.waitForTimeout(2500);
        expect(await readsOfSwitch('Gamma')).toEqual([]);
        await expect(programme('Gamma')).toContainText('First Gamma');

        await guide.locator('.guide-toolbar__scope').click();
        await page
            .locator('[role=menuitemradio]')
            .filter({ hasText: 'Favorites' })
            .first()
            .click();
        await expect(guide.locator('app-epg-guide-row')).toHaveCount(2);
        await expect(programme('Beta')).toContainText('First Beta');
        expect(await readsOfSwitch('Beta')).toEqual([]);
        await expect(programme('Beta')).toContainText('First Beta');

        await clearCalls(app);
        epgServer.setBody(xmltv('Second'));
        await page.evaluate(
            (url) =>
                (
                    window as unknown as { electron: ElectronBridgeApi }
                ).electron.forceFetchEpg(url),
            epgServer.resourceUrl
        );
        await expect(programme('Beta')).toContainText('Second Beta', {
            timeout: 20000,
        });
        // The reload went through the calls that the switches did not make.
        const reload = await recordedCalls(app);
        expect(reload).toContain(COVERAGE);
        expect(reload).toContain(PROGRAMMES);
    } finally {
        await closeElectronApp(app);
        await playlistServer.close();
        await epgServer.close();
    }
});
