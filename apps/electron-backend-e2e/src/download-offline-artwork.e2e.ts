import { mkdirSync, readdirSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import type { DownloadMetadataSnapshot } from '@iptvnator/shared/interfaces';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    test,
} from './electron-test-fixtures';
import { startDownload } from './downloads.e2e-support';
import { navigateWithinWorkspace } from './workspace-route.e2e-support';

// Synthetic 1×1 PNG; every artwork path serves it under its own URL.
const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
);
const MEDIA = Buffer.alloc(32 * 1024, 7);
const LOCAL_ARTWORK = /^iptvnator-artwork:\/\/image\/[0-9a-f]{64}$/;

async function startArtworkServer(): Promise<{
    server: Server;
    origin: string;
}> {
    const server = createServer((req, res) => {
        if (req.url?.startsWith('/images/') && req.url.endsWith('.png')) {
            res.writeHead(200, { 'Content-Type': 'image/png' });
            res.end(PNG);
            return;
        }
        if (req.url?.startsWith('/media/')) {
            res.writeHead(200, {
                'Content-Length': MEDIA.length,
                'Content-Type': 'video/mp4',
            });
            res.end(MEDIA);
            return;
        }
        res.writeHead(404).end();
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const { port } = server.address() as AddressInfo;
    return { origin: `http://127.0.0.1:${port}`, server };
}

function snapshot(
    origin: string,
    mediaKind: 'movie' | 'series',
    name: string,
    extra: Partial<DownloadMetadataSnapshot> = {}
): DownloadMetadataSnapshot {
    return {
        backdropUrl: `${origin}/images/${name}-backdrop.png`,
        language: 'en',
        mediaKind,
        posterUrl: `${origin}/images/${name}-poster.png`,
        title: name,
        version: 1,
        ...extra,
    };
}

async function offlineArtwork(
    page: Page,
    id: number
): Promise<Record<string, string>> {
    return page.evaluate(
        async (downloadId) =>
            ({
                ...((await window.electron?.downloadsGet?.(downloadId))
                    ?.offlineArtwork ?? {}),
            }) as Record<string, string>,
        id
    );
}

async function expectLoadedImage(page: Page, selector: string): Promise<void> {
    const image = page.locator(selector).first();
    await expect(image).toHaveAttribute('src', LOCAL_ARTWORK);
    await expect
        .poll(() =>
            image.evaluate(
                (element) =>
                    (element as HTMLImageElement).complete &&
                    (element as HTMLImageElement).naturalWidth
            )
        )
        .toBe(1);
}

test.describe('Electron offline download artwork', () => {
    test('@downloads @electron shows cached artwork with the network blocked and cleans it on removal', async ({
        dataDir,
    }) => {
        const { origin, server } = await startArtworkServer();
        let serverOpen = true;
        const app = await launchElectronApp(dataDir);
        try {
            const page = app.mainWindow;
            const downloadsDir = join(dataDir, 'e2e-offline-artwork');
            mkdirSync(downloadsDir, { recursive: true });
            await app.electronApp.evaluate(({ dialog }, folder) => {
                dialog.showOpenDialog = async () =>
                    ({ canceled: false, filePaths: [folder] }) as Awaited<
                        ReturnType<typeof dialog.showOpenDialog>
                    >;
            }, downloadsDir);
            await page.getByRole('button', { name: 'Open downloads' }).click();
            await page.waitForURL(/\/workspace\/downloads(?:\?.*)?$/);
            await page.getByRole('button', { name: 'Change folder' }).click();
            await expect(page.getByTestId('downloads-folder')).toContainText(
                'e2e-offline-artwork'
            );

            const playlistId = 'offline-artwork-source';
            const movieId = await startDownload(page, {
                contentType: 'vod',
                downloadFolder: downloadsDir,
                metadataSnapshot: snapshot(origin, 'movie', 'harbor-lights'),
                playlistId,
                posterUrl: `${origin}/images/harbor-lights-poster.png`,
                title: 'Harbor Lights',
                url: `${origin}/media/harbor-lights.mp4`,
                xtreamId: 9701,
            });
            const episodeId = await startDownload(page, {
                contentType: 'episode',
                downloadFolder: downloadsDir,
                episodeNumber: 1,
                metadataSnapshot: snapshot(origin, 'series', 'quiet-valley', {
                    episode: {
                        episodeNumber: 1,
                        seasonNumber: 1,
                        stillUrl: `${origin}/images/quiet-valley-still-1.png`,
                        title: 'Arrival',
                    },
                }),
                playlistId,
                posterUrl: `${origin}/images/quiet-valley-poster.png`,
                seasonNumber: 1,
                seriesXtreamId: 9800,
                title: 'Quiet Valley - S01E01 - Arrival',
                url: `${origin}/media/quiet-valley-1.mp4`,
                xtreamId: 9801,
            });

            await expect
                .poll(
                    async () =>
                        Object.keys(await offlineArtwork(page, movieId)).length,
                    {
                        timeout: 30000,
                    }
                )
                .toBe(2);
            await expect
                .poll(
                    async () =>
                        Object.keys(await offlineArtwork(page, episodeId))
                            .length,
                    {
                        timeout: 30000,
                    }
                )
                .toBe(3);
            const userData = await app.electronApp.evaluate(({ app }) =>
                app.getPath('userData')
            );
            const artworkDir = join(userData, 'download-artwork');
            expect(readdirSync(artworkDir)).toHaveLength(5);

            // Block the network: the only artwork origin goes away.
            await new Promise<void>((resolve) => server.close(() => resolve()));
            serverOpen = false;
            // Every image below is created after the server closed.
            await navigateWithinWorkspace(
                page,
                `/workspace/downloads/${movieId}`
            );
            await expectLoadedImage(page, 'img.poster__image');
            await expectLoadedImage(page, 'img.hero__backdrop-image');

            await navigateWithinWorkspace(
                page,
                `/workspace/downloads/${episodeId}`
            );
            await expectLoadedImage(page, 'img.poster__image');
            await expectLoadedImage(page, 'img.hero__backdrop-image');

            await navigateWithinWorkspace(page, '/workspace/downloads');
            await expectLoadedImage(
                page,
                `[data-test-id="download-library-movie-${movieId}"] img`
            );
            await expectLoadedImage(
                page,
                `[data-test-id="download-library-series-${playlistId}-9800"] img`
            );

            const stillUrl = (await offlineArtwork(page, episodeId))[
                `${origin}/images/quiet-valley-still-1.png`
            ];
            expect(stillUrl).toMatch(LOCAL_ARTWORK);
            expect(
                await page.evaluate(
                    (url) =>
                        new Promise<number>((resolve) => {
                            const image = new Image();
                            image.onload = () => resolve(image.naturalWidth);
                            image.onerror = () => resolve(0);
                            image.src = url;
                        }),
                    stillUrl
                )
            ).toBe(1);

            const removed = await page.evaluate(
                async (id) => window.electron?.downloadsRemove?.(id),
                movieId
            );
            expect(removed?.success).toBe(true);
            await expect
                .poll(() => readdirSync(artworkDir).length, { timeout: 15000 })
                .toBe(3);
        } finally {
            await closeElectronApp(app);
            if (serverOpen) {
                await new Promise<void>((resolve) =>
                    server.close(() => resolve())
                );
            }
        }
    });
});
