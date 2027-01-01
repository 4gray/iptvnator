import { createServer, request } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import type { FavoriteEntry } from '@iptvnator/shared/interfaces/favorites-sync';
import { startSourceSyncServer } from './source-sync-test-server';
import {
    launchElectronApp,
    closeElectronApp,
    openSettings,
    openSettingsSection,
    openSources,
    sourceRowByTitle,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

test.skip(
    process.env['IPTVNATOR_E2E_SOURCE_SYNC'] !== '1',
    'Requires isolated source-sync configuration'
);

test('saves an uncached Xtream favorite offline, survives Electron restart and syncs on recovery @xtream @electron @persistence', async () => {
    const backend = await startSourceSyncServer();
    let offline = false;
    let favoritesOffline = true;
    let inventoryOffline = false;
    let inventoryFailures = 0;
    let favoriteRequests = 0;
    const proxy = createServer((incoming, outgoing) => {
        const inventoryUnavailable =
            inventoryOffline && incoming.url?.split('?')[0] === '/v1/sources';
        if (inventoryUnavailable) inventoryFailures++;
        if (incoming.url?.startsWith('/v1/favorites')) favoriteRequests++;
        if (
            offline ||
            inventoryUnavailable ||
            (favoritesOffline && incoming.url?.startsWith('/v1/favorites'))
        ) {
            outgoing.writeHead(503, { 'Content-Type': 'application/json' });
            outgoing.end(JSON.stringify({ error: 'Synthetic outage' }));
            return;
        }
        const upstream = request(
            new URL(backend.apiUrl),
            {
                path: incoming.url,
                method: incoming.method,
                headers: incoming.headers,
            },
            (response) => {
                outgoing.writeHead(response.statusCode!, response.headers);
                response.pipe(outgoing);
            }
        );
        upstream.on('error', () => {
            outgoing.writeHead(502);
            outgoing.end();
        });
        incoming.pipe(upstream);
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const apiUrl = `http://127.0.0.1:${(proxy.address() as { port: number }).port}`;
    const directory = mkdtempSync(
        join(tmpdir(), 'iptvnator-uncached-favorites-')
    );
    let desktop: Awaited<ReturnType<typeof launchElectronApp>> | undefined;
    const sourceId = 'synthetic-uncached-xtream';
    const title = 'Synthetic offline favorites';
    const settings = async (page: Page) => {
        await openSettings(page);
        await openSettingsSection(page, 'server');
    };
    const detail = async (page: Page) => {
        await openSources(page);
        await sourceRowByTitle(page, title)
            .getByText(title, { exact: true })
            .click();
        await waitForXtreamWorkspaceReady(page);
        await page.getByRole('link', { name: 'Movies', exact: true }).click();
        await page.locator('.category-item').first().click();
        await page
            .locator('.content-card__activation, app-grid-list mat-card')
            .first()
            .click();
    };
    try {
        const { instanceId } = await (
            await fetch(`${backend.apiUrl}/v1/instance`)
        ).json();
        const headers = {
            'Content-Type': 'application/json',
            'X-IPTVnator-Instance-Id': instanceId,
        };
        expect(
            (
                await fetch(`${backend.apiUrl}/v1/sources/${sourceId}`, {
                    method: 'PUT',
                    headers: { ...headers, 'If-None-Match': '*' },
                    body: JSON.stringify({
                        id: sourceId,
                        title,
                        kind: 'xtream',
                        serverUrl: `http://localhost:${process.env['XTREAM_MOCK_PORT'] ?? '3318'}`,
                        username: 'marketing',
                        password: 'marketing',
                    }),
                })
            ).status
        ).toBe(201);
        writeFileSync(
            join(directory, 'source-server.json'),
            JSON.stringify({ apiUrl, instanceId })
        );
        desktop = await launchElectronApp(directory);
        await settings(desktop.mainWindow);
        await desktop.mainWindow
            .getByTestId('favorites-sync-enabled')
            .getByRole('checkbox')
            .check();
        await expect(
            desktop.mainWindow.getByTestId('favorites-sync-state')
        ).toContainText('unavailable');
        await detail(desktop.mainWindow);
        offline = true;
        await desktop.mainWindow
            .getByRole('button', { name: /add to favorites/i })
            .first()
            .click();
        await expect(
            desktop.mainWindow
                .getByRole('button', { name: /remove from favorites/i })
                .first()
        ).toBeVisible();
        const list = async () =>
            (
                await (
                    await fetch(
                        `${backend.apiUrl}/v1/favorites/sources/${sourceId}/items`,
                        { headers }
                    )
                ).json()
            ).entries;
        expect(await list()).toHaveLength(0);
        const storedFavorites = (page: Page) =>
            page.evaluate(
                async ({ instanceId, sourceId }) =>
                    (await window.electron.favoritesLocalRequest!({
                        operation: 'list',
                        instanceId,
                        sourceId,
                    })) as FavoriteEntry[],
                { instanceId, sourceId }
            );
        await expect
            .poll(() => storedFavorites(desktop!.mainWindow), {
                timeout: 20000,
            })
            .toMatchObject([
                {
                    address: {
                        instanceId,
                        sourceId,
                        scope: 'shared',
                        content: { provider: 'xtream', kind: 'movie' },
                    },
                    record: {
                        state: { member: true },
                        pending: [{ operation: { member: true } }],
                    },
                },
            ]);
        const saved = await storedFavorites(desktop.mainWindow);
        expect(saved).toHaveLength(1);
        expect(saved[0].address.sourceIncarnation).toMatch(/^local:/);
        expect(saved[0].record.pending).toHaveLength(1);
        expect(saved[0].record.pending[0].address).toEqual(saved[0].address);
        await closeElectronApp(desktop);
        desktop = undefined;
        desktop = await launchElectronApp(directory);
        // This tokenless server previously confirmed that categories are local.
        // Both the pending write and the user's offline catalogue must survive.
        await expect
            .poll(() => storedFavorites(desktop!.mainWindow), {
                timeout: 20000,
            })
            .toEqual(saved);
        await detail(desktop.mainWindow);
        await expect(
            desktop.mainWindow
                .getByRole('button', { name: /remove from favorites/i })
                .first()
        ).toBeVisible();
        expect(await list()).toHaveLength(0);
        offline = false;
        favoritesOffline = false;
        inventoryOffline = true;
        const requestsBeforeInventoryRecovery = favoriteRequests;
        await settings(desktop.mainWindow);
        // Native IPC can reach favorites while the source inventory still fails.
        // Wait for two real refresh attempts, not just a transient UI state.
        await expect
            .poll(() => inventoryFailures, { timeout: 20000 })
            .toBeGreaterThanOrEqual(2);
        expect(favoriteRequests).toBe(requestsBeforeInventoryRecovery);
        expect(await list()).toHaveLength(0);
        inventoryOffline = false;
        // The regular reconnect timer must deliver without a manual refresh.
        await expect
            .poll(
                async () =>
                    (await list()).filter(
                        (row: { state: { member: boolean } }) =>
                            row.state.member
                    ).length,
                { timeout: 20000 }
            )
            .toBe(1);
        const delivered = await list();
        expect(delivered).toEqual([
            expect.objectContaining({
                address: expect.objectContaining({
                    sourceId,
                    scope: 'shared',
                    content: saved[0].address.content,
                }),
                state: expect.objectContaining({ member: true }),
            }),
        ]);
        expect(delivered[0].address.sourceIncarnation).not.toBe(
            saved[0].address.sourceIncarnation
        );
        await expect(
            desktop.mainWindow.getByTestId('favorites-sync-state')
        ).toContainText('Favorites synchronized');
        await detail(desktop.mainWindow);
        await desktop.mainWindow
            .getByRole('button', { name: /remove from favorites/i })
            .first()
            .click();
        await expect
            .poll(
                async () =>
                    (await list()).filter(
                        (row: { state: { member: boolean } }) =>
                            row.state.member
                    ).length
            )
            .toBe(0);
    } finally {
        try {
            if (desktop) await closeElectronApp(desktop);
        } finally {
            proxy.closeAllConnections();
            await new Promise<void>((resolve) => proxy.close(() => resolve()));
            await backend.close();
            rmSync(directory, { recursive: true, force: true });
        }
    }
});
