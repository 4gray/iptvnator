import { createServer, type Server, type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { navigationPortalResponse } from '@iptvnator/shared/testing';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openGlobalFavorites,
    openSettings,
    openSettingsSection,
    saveSettings,
    switchUnifiedCollectionContent,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

const movie = readFileSync(
    join(__dirname, '../../xtream-mock-server/src/fixtures/episode.mkv')
);
/** Partial answers force several requests, as a feature-length file does. */
const CHUNK = 96 * 1024;
/** Lets playback start on the first host before the next request moves on. */
const NEXT_REDIRECT_DELAY_MS = 3000;

function listen(server: Server): Promise<string> {
    return new Promise((resolve) =>
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            if (!address || typeof address === 'string')
                throw new Error('Fixture port missing');
            resolve(`http://127.0.0.1:${address.port}`);
        })
    );
}

function sendRange(range: string | undefined, response: ServerResponse): void {
    const start = Number(/bytes=(\d+)-/.exec(range ?? '')?.[1] ?? 0);
    const end = Math.min(start + CHUNK, movie.length) - 1;
    response.writeHead(206, {
        'content-type': 'video/x-matroska',
        'accept-ranges': 'bytes',
        'content-range': `bytes ${start}-${end}/${movie.length}`,
        'content-length': end - start + 1,
        'access-control-allow-origin': '*',
    });
    response.end(movie.subarray(start, end + 1));
}

for (const player of ['videojs', 'html5', 'artplayer'] as const) {
    test(`@electron @playback ${player} plays, seeks and restarts a movie whose provider redirects every request to another host`, async ({
        dataDir,
    }) => {
        test.setTimeout(120_000);
        const delivery = [0, 1].map(() =>
            createServer((request, response) =>
                sendRange(request.headers.range, response)
            )
        );
        const hosts = await Promise.all(delivery.map(listen));
        let requests = 0;
        const portal = createServer((request, response) => {
            const url = new URL(request.url ?? '/', 'http://synthetic.invalid');
            if (url.pathname.startsWith('/movie/')) {
                const location = `${hosts[requests++ % hosts.length]}/file.mkv`;
                setTimeout(
                    () => {
                        response.writeHead(302, {
                            location,
                            'access-control-allow-origin': '*',
                        });
                        response.end();
                    },
                    /bytes=0-/.test(request.headers.range ?? '')
                        ? 0
                        : NEXT_REDIRECT_DELAY_MS
                );
                return;
            }
            response.setHeader('content-type', 'application/json');
            response.end(
                JSON.stringify(
                    navigationPortalResponse(url.searchParams)
                ).replaceAll('"mp4"', '"mkv"')
            );
        });
        const serverUrl = await listen(portal);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            if (player !== 'videojs') {
                await openSettings(page);
                await openSettingsSection(page, 'playback');
                await page.getByTestId('select-video-player').click();
                await page.getByTestId(player).click();
                await saveSettings(page);
            }
            await addXtreamPortal(page, {
                serverUrl,
                name: 'Synthetic Redirect Source',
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
            await openGlobalFavorites(page);
            await switchUnifiedCollectionContent(page, 'Movies');
            await page.locator('app-content-card').first().click();
            await page
                .locator('app-portal-detail-shell')
                .getByRole('button', { name: /^Play/ })
                .first()
                .click();

            const video = page.locator('app-web-player-view video').first();
            const time = () =>
                video.evaluate((v: HTMLVideoElement) => v.currentTime);
            // `autoplay` waits for more buffered media than this short clip has.
            await expect
                .poll(() =>
                    video.evaluate((v: HTMLVideoElement) => v.readyState)
                )
                .toBeGreaterThanOrEqual(3);
            await video.evaluate((v: HTMLVideoElement) => v.play());
            await expect.poll(time, { timeout: 30_000 }).toBeGreaterThan(0.5);
            await expect(
                page.getByTestId('playback-diagnostic-banner')
            ).toHaveCount(0);
            expect(requests).toBeGreaterThan(1);

            const target = await video.evaluate((v: HTMLVideoElement) => {
                v.currentTime = v.duration * 0.6;
                return v.currentTime;
            });
            await expect
                .poll(time, { timeout: 30_000 })
                .toBeGreaterThan(target + 0.2);

            await page.mouse.move(400, 300);
            await page
                .locator('[data-test-id="player-start-over"]')
                .click({ timeout: 10_000 });
            await expect.poll(time, { timeout: 30_000 }).toBeLessThan(target);
            await expect.poll(time, { timeout: 30_000 }).toBeGreaterThan(0.3);
            await page.screenshot({
                path: test.info().outputPath(`start-over-${player}.png`),
            });
        } finally {
            await closeElectronApp(app);
            for (const server of [portal, ...delivery]) {
                server.closeAllConnections();
                server.close();
            }
        }
    });
}
