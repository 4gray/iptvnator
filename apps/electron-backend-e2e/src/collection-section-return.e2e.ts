import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { navigationPortalResponse } from '@iptvnator/shared/testing';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openGlobalFavorites,
    openGlobalRecent,
    switchUnifiedCollectionContent,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

const movie = readFileSync(
    join(__dirname, '../../xtream-mock-server/src/fixtures/episode.mkv')
);

test('@electron @xtream the active Favorites or Recently viewed rail link returns from a playing movie to the list', async ({
    dataDir,
}) => {
    test.setTimeout(120_000);
    const portal = createServer((request, response) => {
        const url = new URL(request.url ?? '/', 'http://synthetic.invalid');
        if (url.pathname.startsWith('/movie/')) {
            response.writeHead(200, {
                'content-type': 'video/x-matroska',
                'content-length': movie.length,
            });
            response.end(movie);
            return;
        }
        response.setHeader('content-type', 'application/json');
        response.end(
            JSON.stringify(
                navigationPortalResponse(url.searchParams)
            ).replaceAll('"mp4"', '"mkv"')
        );
    });
    await new Promise<void>((resolve) =>
        portal.listen(0, '127.0.0.1', resolve)
    );
    const address = portal.address();
    if (!address || typeof address === 'string')
        throw new Error('Fixture port missing');
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await addXtreamPortal(page, {
            serverUrl: `http://127.0.0.1:${address.port}`,
            name: 'Synthetic Section Source',
            username: 'synthetic-a',
            password: 'synthetic-only',
        });
        await waitForXtreamWorkspaceReady(page);
        const playlistId = /xtreams\/([^/]+)/.exec(page.url())?.[1];
        if (!playlistId) throw new Error('Synthetic source missing');
        await page.evaluate(async (id) => {
            const [item] = await window.electron.dbGetContent(id, 'movie');
            await window.electron.dbAddFavorite(item.id, id);
        }, playlistId);

        // Playing the favorite for a few seconds puts it into the history.
        for (const [open, section] of [
            [openGlobalFavorites, 'global-favorites'],
            [openGlobalRecent, 'global-recent'],
        ] as const) {
            await open(page);
            await switchUnifiedCollectionContent(page, 'Movies');
            const card = page.locator('app-content-card').first();
            await card.click();
            await page
                .locator('app-portal-detail-shell')
                .getByRole('button', { name: /^(Play|Continue|Resume)/ })
                .first()
                .click();
            // The previous title can still be playing in the mini player.
            const player = page
                .locator('app-portal-inline-player app-web-player-view video')
                .first();
            await expect
                .poll(() =>
                    player.evaluate((v: HTMLVideoElement) => v.readyState)
                )
                .toBeGreaterThanOrEqual(3);
            await player.evaluate((v: HTMLVideoElement) => v.play());
            await expect
                .poll(() =>
                    player.evaluate((v: HTMLVideoElement) => v.currentTime)
                )
                .toBeGreaterThan(4);
            await expect(page.getByTestId('mini-player')).toHaveCount(0);

            await page
                .locator(`app-workspace-shell-rail-links a[href*="${section}"]`)
                .click();

            await expect(card).toBeVisible();
            await expect(player).toHaveCount(0);
            await expect(page.getByTestId('mini-player')).toBeVisible();
            await page.screenshot({
                path: test.info().outputPath(`${section}.png`),
            });
        }
    } finally {
        await closeElectronApp(app);
        portal.closeAllConnections();
        portal.close();
    }
});
