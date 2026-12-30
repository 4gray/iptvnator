import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { openAddSourceForm } from './add-source-form';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    openAddPlaylistDialog,
    openSettings,
    openSettingsSection,
    saveSettings,
    test,
} from './electron-test-fixtures';

const segment = readFileSync(
    join(__dirname, '../../xtream-mock-server/src/fixtures/live.mpegts')
);

/** 125 segments of 6 s; the live window moves on with the clock. */
function mediaPlaylist(finished: boolean, startedAt: number): string {
    const first = finished ? 0 : Math.floor((Date.now() - startedAt) / 6000);
    return [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        '#EXT-X-TARGETDURATION:6',
        `#EXT-X-MEDIA-SEQUENCE:${first}`,
        ...Array.from(
            { length: 125 },
            (_, index) =>
                `#EXT-X-DISCONTINUITY\n#EXTINF:6,\n/segment-${first + index}.ts`
        ),
        ...(finished ? ['#EXT-X-ENDLIST'] : []),
    ].join('\n');
}

for (const engine of ['native', 'frame-copy'] as const)
    test(`@electron @playback @embedded-mpv a film behind a channel-like M3U URL can be seeked, a broadcast stays live (${engine})`, async ({
        dataDir,
    }, testInfo) => {
        const startedAt = Date.now();
        const server = createServer((request, response) => {
            const path = request.url ?? '/';
            if (path.endsWith('.m3u8')) {
                response.setHeader(
                    'content-type',
                    'application/vnd.apple.mpegurl'
                );
                response.end(
                    mediaPlaylist(path.startsWith('/film'), startedAt)
                );
                return;
            }
            response.setHeader('content-type', 'video/mp2t');
            response.end(segment);
        });
        await new Promise<void>((resolve) =>
            server.listen(0, '127.0.0.1', resolve)
        );
        const host = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        const app = await launchElectronApp(dataDir, {
            env: {
                IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT: '1',
                IPTVNATOR_EMBEDDED_MPV_ALLOW_HOMEBREW: '1',
                ...(engine === 'frame-copy'
                    ? { IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY: '1' }
                    : {}),
            },
        });
        const page = app.mainWindow;
        try {
            const support = await page.evaluate(() =>
                window.electron.getEmbeddedMpvSupport()
            );
            test.skip(
                !support.supported ||
                    (support.engine === 'frame-copy') !==
                        (engine === 'frame-copy'),
                `Embedded MPV (${engine}) unavailable`
            );
            await openSettings(page);
            await openSettingsSection(page, 'playback');
            await page.getByTestId('select-video-player').click();
            await page.getByTestId('embedded-mpv').click();
            await saveSettings(page);
            // Without a sound device MPV would drop the audio track.
            await page.evaluate(() =>
                window.electron.updateSettings({
                    embeddedMpvExtraOptions: 'ao=null',
                })
            );

            await openAddPlaylistDialog(page);
            const dialog = page.getByRole('dialog');
            await openAddSourceForm(dialog, 'text');
            await dialog
                .locator('textarea')
                .fill(
                    [
                        '#EXTM3U',
                        '#EXTINF:-1,Synthetic Film',
                        `${host}/film.ism/.m3u8`,
                        '#EXTINF:-1,Synthetic News',
                        `${host}/news/index.m3u8`,
                    ].join('\n')
                );
            await dialog
                .getByRole('button', { name: 'Add source', exact: true })
                .click();

            const row = (name: string) =>
                page
                    .locator('[data-test-id="channel-item"]')
                    .filter({ hasText: name });
            const player = page.locator('app-embedded-mpv-player');
            // The native view has its own strip instead of the shared controls.
            const seek =
                engine === 'native'
                    ? player.getByRole('button', {
                          name: 'Forward 10 seconds',
                          exact: true,
                      })
                    : player.getByRole('slider', {
                          name: 'Playback position',
                          exact: true,
                      });
            const live = player.getByLabel('Live stream', { exact: true });

            await row('Synthetic News').click();
            await expect(live).toBeVisible({ timeout: 30_000 });
            // Longer than the player needs to find out about the film below.
            await page.waitForTimeout(6000);
            await expect(live).toBeVisible();
            await expect(seek).toHaveCount(0);

            await row('Synthetic Film').click();
            await expect(seek).toHaveCount(1, { timeout: 30_000 });
            await expect(live).toHaveCount(0);
            await expect(seek).toBeEnabled({ timeout: 30_000 });
            await player.hover();
            await page.screenshot({
                path: testInfo.outputPath(`found-film-mpv-${engine}.png`),
            });
        } finally {
            await closeElectronApp(app);
            server.close();
        }
    });
