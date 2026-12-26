import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    channelItemByTitle,
    closeElectronApp,
    expect,
    goToDashboard,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    saveSettings,
    test,
    workspaceRoot,
    type LaunchedElectronApp,
} from './electron-test-fixtures';
import {
    alsoClosing,
    createLocalMediaServer,
    installEmbeddedMpvSessionCapture,
    type LocalMediaServer,
} from './embedded-mpv-frame-copy-packaged-fixtures';

test('@playback @electron @embedded-mpv the mini player takes the running frame-copy session and gives it back', async ({
    dataDir,
}) => {
    test.setTimeout(120000);
    let app: LaunchedElectronApp | undefined;
    let mediaResources: LocalMediaServer | undefined;
    try {
        app = await launchElectronApp(dataDir, {
            env: {
                IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT: '1',
                IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY: '1',
                IPTVNATOR_EMBEDDED_MPV_ALLOW_HOMEBREW: '1',
            },
        });
        const mainPid = app.electronApp.process().pid;
        // Windows has no `ps`: the session id checks cover it there.
        const countsHelpers = process.platform !== 'win32';
        const helperCount = () =>
            execFileSync('ps', ['-axo', 'ppid=,command='], { encoding: 'utf8' })
                .split('\n')
                .filter(
                    (line) =>
                        Number(line.trim().split(/\s+/)[0]) === mainPid &&
                        line.includes('iptvnator_mpv_helper')
                ).length;
        const page = app.mainWindow;

        const support = await page.evaluate(() =>
            window.electron.getEmbeddedMpvSupport()
        );
        test.skip(
            !support.supported || support.engine !== 'frame-copy',
            `Requires real frame-copy runtime: ${JSON.stringify(support)}`
        );
        const segment = await createLocalMediaServer({
            body: readFileSync(
                join(
                    workspaceRoot,
                    'apps/xtream-mock-server/src/fixtures/live.mpegts'
                )
            ),
            resourcePath: '/synthetic-segment.ts',
            contentType: 'video/mp2t',
        });
        mediaResources = segment;
        const media = await createLocalMediaServer({
            body: Buffer.from(
                [
                    '#EXTM3U',
                    '#EXT-X-VERSION:3',
                    '#EXT-X-TARGETDURATION:7',
                    '#EXT-X-PLAYLIST-TYPE:VOD',
                    ...Array.from({ length: 12 }, (_, index) => [
                        ...(index ? ['#EXT-X-DISCONTINUITY'] : []),
                        '#EXTINF:6.022,',
                        `${segment.url}?segment=${index}`,
                    ]).flat(),
                    '#EXT-X-ENDLIST',
                    '',
                ].join('\n')
            ),
            resourcePath: '/synthetic-movie.m3u8',
            contentType: 'application/vnd.apple.mpegurl',
        });
        mediaResources = alsoClosing(mediaResources, media);

        await openSettings(page);
        await openSettingsSection(page, 'playback');
        await page.getByTestId('select-video-player').click();
        await page.getByTestId('embedded-mpv').click();
        const toggle = page
            .getByTestId('mini-player-toggle')
            .getByRole('switch');
        await expect(toggle).toHaveAttribute('aria-checked', 'false');
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-checked', 'true');
        await saveSettings(page);
        await goToDashboard(page);

        const playlist = join(dataDir, 'synthetic-mini-player.m3u');
        writeFileSync(
            playlist,
            [
                '#EXTM3U',
                `#EXTINF:-1 group-title="Live",Synthetic channel\n${media.url}`,
            ].join('\n')
        );
        await installEmbeddedMpvSessionCapture(app);
        await importM3uPlaylistFromNativeDialog(app, playlist);
        await channelItemByTitle(page, 'Synthetic channel').first().click();
        const playlistUrl = page.url();

        const pageCanvas = page.locator(
            'app-video-player canvas[data-embedded-mpv-frame]'
        );
        await expect
            .poll(() => pageCanvas.getAttribute('data-session-id'))
            .toBeTruthy();
        const sessionId =
            (await pageCanvas.getAttribute('data-session-id')) ?? '';
        const snapshot = () =>
            page.evaluate(
                (id) =>
                    window.__packagedEmbeddedMpvSessions
                        ?.filter((session) => session.id === id)
                        .at(-1),
                sessionId
            );
        await expect
            .poll(async () => (await snapshot())?.status)
            .toBe('playing');
        await expect
            .poll(async () => (await snapshot())?.positionSeconds ?? 0)
            .toBeGreaterThan(2);
        expect(countsHelpers ? helperCount() : 1).toBe(1);

        // Minimize from the controls. The same session must keep running.
        await page.locator('app-video-player app-embedded-mpv-player').hover();
        await page.getByTestId('player-minimize').click();
        const miniCanvas = page.locator(
            '[data-test-id="mini-player"] canvas[data-embedded-mpv-frame]'
        );
        await expect(miniCanvas).toHaveAttribute('data-session-id', sessionId);
        // The test stream loops, so "still running" is a position that
        // moves, not one that only grows.
        const inWindow = (await snapshot())?.positionSeconds ?? 0;
        await expect
            .poll(async () => (await snapshot())?.positionSeconds ?? 0)
            .not.toBe(inWindow);
        expect((await snapshot())?.status).toBe('playing');
        expect(countsHelpers ? helperCount() : 1).toBe(1);
        // No second session was ever created for the window.
        expect(
            await page.evaluate(
                () =>
                    new Set(
                        window.__packagedEmbeddedMpvSessions?.map(
                            (session) => session.id
                        )
                    ).size
            )
        ).toBe(1);

        // Pause and mute in the window act on that same session.
        const windowControls = page.locator('[data-test-id="mini-player"]');
        // The controls show on hover: point at the window before each click.
        const press = async (id: string) => {
            await windowControls.hover();
            await windowControls.locator(`[data-test-id="${id}"]`).click();
        };
        await press('mini-player-pause');
        await expect
            .poll(async () => (await snapshot())?.status)
            .toBe('paused');
        await press('mini-player-pause');
        await expect
            .poll(async () => (await snapshot())?.status)
            .toBe('playing');
        await press('mini-player-mute');
        await expect.poll(async () => (await snapshot())?.volume).toBe(0);
        await press('mini-player-mute');
        await expect
            .poll(async () => (await snapshot())?.volume ?? 0)
            .toBeGreaterThan(0);

        // Going back: the page takes that session over again.
        const mini = page.locator('[data-test-id="mini-player"]');
        await mini.hover();
        await mini.locator('[data-test-id="mini-player-expand"]').click();
        await page.waitForURL(playlistUrl);
        await expect(mini).toHaveCount(0);
        await expect(pageCanvas).toHaveAttribute('data-session-id', sessionId);
        const onPage = (await snapshot())?.positionSeconds ?? 0;
        await expect
            .poll(async () => (await snapshot())?.positionSeconds ?? 0)
            .not.toBe(onPage);
        expect((await snapshot())?.status).toBe('playing');
        expect(countsHelpers ? helperCount() : 1).toBe(1);

        // Closing the window ends the stream: nothing keeps playing unseen.
        await goToDashboard(page);
        await expect(miniCanvas).toHaveAttribute('data-session-id', sessionId);
        await mini.hover();
        await mini.locator('[data-test-id="mini-player-close"]').click();
        await expect(mini).toHaveCount(0);
        await expect.poll(() => (countsHelpers ? helperCount() : 0)).toBe(0);
    } finally {
        if (app) await closeElectronApp(app);
        await mediaResources?.close();
    }
});
