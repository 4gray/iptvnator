import type { ElectronApplication, Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    test,
} from './electron-test-fixtures';

/** What Chromium would use for a remote URL under the applied proxy. */
function resolveRemote(app: ElectronApplication): Promise<string> {
    return app.evaluate(({ session }) =>
        session.defaultSession.resolveProxy('https://example.com')
    );
}

/** A portal request through the real IPC and main-process request layer. */
function requestPortal(page: Page, url: string): Promise<string> {
    return page.evaluate(async (url) => {
        try {
            await window.electron.xtreamRequest({
                url,
                params: {
                    username: 'test',
                    password: 'test',
                    action: 'get_account_info',
                },
            });
            return 'ok';
        } catch (error) {
            return error instanceof Error ? error.message : String(error);
        }
    }, url);
}

async function chooseMode(page: Page, name: string): Promise<void> {
    await page.getByTestId('proxy-mode').click();
    await page.getByRole('option', { name, exact: true }).click();
}

test.describe('Proxy settings', () => {
    let server: Server;
    let origin: string;
    let hits: number;

    test.beforeEach(async () => {
        hits = 0;
        server = createServer((_request, response) => {
            hits += 1;
            response.setHeader('content-type', 'application/json');
            response.end('{"user_info":{"auth":1,"status":"Active"}}');
        });
        await new Promise<void>((resolve) =>
            server.listen(0, '127.0.0.1', resolve)
        );
        origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    test.afterEach(async () => {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
    });

    test('@settings @electron blocks requests while proxy.json is damaged and recovers after a save', async ({
        dataDir,
    }) => {
        const file = join(dataDir, 'proxy.json');
        mkdirSync(dataDir, { recursive: true });
        writeFileSync(file, '{ "mode": "manual", ');

        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            expect(await resolveRemote(app.electronApp)).toBe(
                'PROXY 127.0.0.1:9'
            );
            expect(await requestPortal(page, origin)).not.toBe('ok');
            expect(hits).toBe(0);

            await page
                .getByRole('button', { name: 'Open proxy settings' })
                .click();
            await expect(page).toHaveURL(/\/workspace\/settings\/proxy$/);
            await expect(page.getByTestId('proxy-config-error')).toBeVisible();

            await chooseMode(page, 'Off');
            await page.getByTestId('proxy-save').click();
            await expect(page.getByTestId('proxy-config-error')).toBeHidden();
            expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
                mode: 'off',
            });
            expect(await resolveRemote(app.electronApp)).toBe('DIRECT');
            expect(await requestPortal(page, origin)).toBe('ok');
            expect(hits).toBe(1);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@settings @electron saves a manual proxy, applies it and keeps it after a restart', async ({
        dataDir,
    }) => {
        let app = await launchElectronApp(dataDir);
        try {
            let page = app.mainWindow;
            await page.locator('a[href$="/workspace/settings"]').click();
            await page.getByTestId('settings-section-proxy').click();
            await expect(page.getByTestId('proxy-url')).toBeHidden();

            await chooseMode(page, 'Manual');
            await page.getByTestId('proxy-url').fill('proxy.example');
            await page.getByTestId('proxy-url').blur();
            await expect(page.getByTestId('proxy-url-error')).toBeVisible();
            await expect(page.getByTestId('proxy-save')).toBeDisabled();

            await page
                .getByTestId('proxy-url')
                .fill('http://proxy.example:8080');
            await page.getByTestId('proxy-bypass').fill('localhost, *.lan');
            await page.getByTestId('proxy-save').click();
            await expect
                .poll(() => resolveRemote(app.electronApp))
                .toBe('PROXY proxy.example:8080');

            await closeElectronApp(app);
            app = await launchElectronApp(dataDir);
            page = app.mainWindow;
            expect(await resolveRemote(app.electronApp)).toBe(
                'PROXY proxy.example:8080'
            );
            await page.locator('a[href$="/workspace/settings"]').click();
            await page.getByTestId('settings-section-proxy').click();
            await expect(page.getByTestId('proxy-url')).toHaveValue(
                'http://proxy.example:8080'
            );
        } finally {
            await closeElectronApp(app);
        }
    });
});
