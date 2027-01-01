import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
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
import { installEmbeddedMpvSessionCapture } from './embedded-mpv-frame-copy-packaged-fixtures';

/** A 60-second clip; the resume point is far past what the test plays. */
const movie = readFileSync(
    join(__dirname, '../../xtream-mock-server/src/fixtures/episode.mkv')
);
const RESUME_SECONDS = 40;

test('@electron @playback @embedded-mpv Start over reloads a resumed movie from its error screen and saves the new progress', async ({
    dataDir,
}) => {
    let available = false;
    const portal = createServer((request, response) => {
        const url = new URL(request.url ?? '/', 'http://synthetic.invalid');
        if (url.pathname.startsWith('/movie/')) {
            if (!available) {
                response.writeHead(404).end();
                return;
            }
            const start = Number(
                /bytes=(\d+)-/.exec(request.headers.range ?? '')?.[1] ?? 0
            );
            response.writeHead(206, {
                'content-type': 'video/x-matroska',
                'accept-ranges': 'bytes',
                'content-range': `bytes ${start}-${movie.length - 1}/${movie.length}`,
                'content-length': movie.length - start,
            });
            response.end(movie.subarray(start));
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
    const app = await launchElectronApp(dataDir, {
        env: {
            IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT: '1',
            IPTVNATOR_EMBEDDED_MPV_ALLOW_HOMEBREW: '1',
        },
    });
    const page = app.mainWindow;
    try {
        const support = await page.evaluate(() =>
            window.electron.getEmbeddedMpvSupport()
        );
        test.skip(!support.supported, 'Embedded MPV unavailable');
        await openSettings(page);
        await openSettingsSection(page, 'playback');
        await page.getByTestId('select-video-player').click();
        await page.getByTestId('embedded-mpv').click();
        await saveSettings(page);
        await addXtreamPortal(page, {
            serverUrl: `http://127.0.0.1:${(portal.address() as AddressInfo).port}`,
            name: 'Synthetic Start Over Source',
            username: 'synthetic-a',
            password: 'synthetic-only',
        });
        await waitForXtreamWorkspaceReady(page);
        const playlistId = /xtreams\/([^/]+)/.exec(page.url())?.[1];
        if (!playlistId) throw new Error('Synthetic source missing');
        await page.evaluate(
            async ({ id, positionSeconds }) => {
                const items = await window.electron.dbGetContent(id, 'movie');
                for (const item of items) {
                    await window.electron.dbAddFavorite(item.id, id);
                    await window.electron.dbSavePlaybackPosition(id, {
                        contentXtreamId: item.xtream_id,
                        contentType: 'vod',
                        positionSeconds,
                        durationSeconds: 60,
                    });
                }
            },
            { id: playlistId, positionSeconds: RESUME_SECONDS }
        );
        await installEmbeddedMpvSessionCapture(app);
        await openGlobalFavorites(page);
        await switchUnifiedCollectionContent(page, 'Movies');
        await page.locator('app-content-card').first().click();
        await page
            .locator('app-portal-detail-shell')
            .getByRole('button', { name: /^(Play|Continue|Resume)/ })
            .first()
            .click();

        const session = () =>
            page.evaluate(() => {
                const last = window.__packagedEmbeddedMpvSessions?.at(-1);
                return {
                    status: last?.status,
                    position: last?.positionSeconds ?? 0,
                };
            });
        await expect
            .poll(async () => (await session()).status, { timeout: 30_000 })
            .toBe('error');

        available = true;
        await page.getByTestId('player-start-over').click();

        await expect
            .poll(session, { timeout: 30_000 })
            .toMatchObject({ status: 'playing' });
        await expect
            .poll(async () => (await session()).position)
            .toBeGreaterThan(0.5);
        expect((await session()).position).toBeLessThan(RESUME_SECONDS - 5);
        await expect
            .poll(() =>
                page.evaluate(async (id) => {
                    const rows =
                        await window.electron.dbGetAllPlaybackPositions(id);
                    return Math.min(...rows.map((row) => row.positionSeconds));
                }, playlistId)
            )
            .toBeLessThan(RESUME_SECONDS - 5);
    } finally {
        await closeElectronApp(app);
        portal.closeAllConnections();
        portal.close();
    }
});
