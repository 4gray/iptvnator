import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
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
    createLocalMediaServer,
    installEmbeddedMpvSessionCapture,
} from './embedded-mpv-frame-copy-packaged-fixtures';

/**
 * The fixture carries English and German audio and English and Russian
 * subtitles, English first. With German audio and Russian subtitles set in
 * Settings, the shared controls switch mpv to those tracks when the file
 * opens; an audio track picked in the player then becomes the saved
 * language. Frame-copy is the Embedded MPV engine that mounts
 * `app-player-controls`; the test skips where that runtime is unavailable.
 */
test('@playback @electron @embedded-mpv frame-copy opens a file in the preferred track languages and remembers a pick', async ({
    dataDir,
}) => {
    const media = await createLocalMediaServer({
        body: readFileSync(
            join(
                workspaceRoot,
                'apps/web-e2e/src/fixtures/playback/episode-languages.webm'
            )
        ),
        resourcePath: '/episode-languages.webm',
        contentType: 'video/webm',
    });
    let app: LaunchedElectronApp | undefined;
    try {
        const launched = await launchElectronApp(dataDir, {
            env: {
                IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT: '1',
                IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY: '1',
                IPTVNATOR_EMBEDDED_MPV_ALLOW_HOMEBREW: '1',
            },
        });
        app = launched;
        const page = launched.mainWindow;
        const support = await page.evaluate(() =>
            window.electron.getEmbeddedMpvSupport()
        );
        test.skip(
            !support.supported || support.engine !== 'frame-copy',
            `Frame-copy runtime unavailable: ${JSON.stringify(support)}`
        );
        const audioSelect = page.getByTestId('select-player-audio-language');
        await openSettings(page);
        await openSettingsSection(page, 'playback');
        await page.getByTestId('select-video-player').click();
        await page.getByTestId('embedded-mpv').click();
        await audioSelect.click();
        await page.getByRole('option', { name: 'German' }).click();
        await page.getByTestId('select-player-subtitle-language').click();
        await page.getByRole('option', { name: 'Russian' }).click();
        await saveSettings(page);
        // A runner without a sound device cannot open an audio output, and
        // mpv then deselects the audio track the test reads.
        await page.evaluate(() =>
            window.electron.updateSettings({
                embeddedMpvExtraOptions: 'ao=null',
            })
        );
        await goToDashboard(page);

        const playlist = join(dataDir, 'languages.m3u');
        writeFileSync(
            playlist,
            `#EXTM3U\n#EXTINF:-1,Two language fixture\n${media.url}\n`
        );
        await installEmbeddedMpvSessionCapture(launched);
        await importM3uPlaylistFromNativeDialog(launched, playlist);
        await channelItemByTitle(page, 'Two language fixture').first().click();

        const selectedLanguages = () =>
            page.evaluate(() => {
                const session = window.__packagedEmbeddedMpvSessions?.at(-1);
                const selected = (
                    tracks: { selected: boolean; language?: string }[]
                ) => tracks.find((track) => track.selected)?.language ?? null;
                return {
                    audio: selected(session?.audioTracks ?? []),
                    subtitle: selected(session?.subtitleTracks ?? []),
                };
            });
        // The local frame-copy runtime can fail a frame-view initialization;
        // a user Retry recovers it (see embedded-mpv-chapters).
        const stalled = page.locator('.embedded-mpv-player__stalled');
        await expect(async () => {
            if (await stalled.isVisible()) {
                await stalled.getByRole('button', { name: 'Retry' }).click();
            }
            expect(await selectedLanguages()).toEqual({
                audio: 'ger',
                subtitle: 'rus',
            });
        }).toPass({ timeout: 30000 });

        // A pick in the settings panel is the viewer's: mpv follows it and
        // Settings shows it as the audio language from now on.
        await page.locator('.embedded-mpv-player__viewport').hover();
        await page.getByTestId('player-controls-settings-button').click();
        await page
            .getByTestId('player-settings-audio')
            .locator(
                '.player-settings__option:not(.player-settings__option--selected)'
            )
            .click();
        await expect
            .poll(async () => (await selectedLanguages()).audio)
            .toBe('eng');

        await openSettings(page);
        await openSettingsSection(page, 'playback');
        await expect(audioSelect).toContainText('English');
    } finally {
        try {
            if (app) {
                await closeElectronApp(app);
            }
        } finally {
            await media.close();
        }
    }
});
