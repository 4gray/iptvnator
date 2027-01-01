import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Locator } from '@playwright/test';
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    clickGridListCardByTitle,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    openWorkspaceSection,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamImportToFinish,
    workspaceRoot,
    xtreamMockServer,
} from './electron-test-fixtures';
import {
    createLocalMediaServer,
    installEmbeddedMpvSessionCapture,
} from './embedded-mpv-frame-copy-packaged-fixtures';
import {
    fetchXtreamSeriesFixture,
    getXtreamTitle,
} from './portal-mock-fixtures';

const credentials = { username: 'minimal', password: 'minimal' };

/**
 * Issue #2617: German audio picked in the first episode stays for the second
 * one, although the audio language in Settings says English by then, so it
 * can only come from the series' own memory. Every episode is the clip with
 * English (default) and German audio. Frame-copy is the Embedded MPV engine
 * with the shared controls; the test skips where it is unavailable.
 */
test('@playback @xtream @electron @embedded-mpv keeps the audio track picked in a series for its next episode', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(120_000);
    await resetMockServers(request, ['xtream']);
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
    // The mock portal, except that every episode is the two-language clip.
    const portal = createServer(async (req, res) => {
        const url = new URL(req.url ?? '/', xtreamMockServer);
        if (url.pathname.startsWith('/series/')) {
            res.writeHead(302, { Location: media.url }).end();
            return;
        }
        const upstream = await fetch(url);
        res.writeHead(upstream.status, {
            'Content-Type':
                upstream.headers.get('content-type') ?? 'application/json',
        });
        res.end(Buffer.from(await upstream.arrayBuffer()));
    });
    await new Promise<void>((resolve) =>
        portal.listen(0, '127.0.0.1', resolve)
    );
    const app = await launchElectronApp(dataDir, {
        env: {
            IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT: '1',
            IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY: '1',
            IPTVNATOR_EMBEDDED_MPV_ALLOW_HOMEBREW: '1',
        },
    });
    const page = app.mainWindow;
    try {
        const support = await page.evaluate(() =>
            window.electron.getEmbeddedMpvSupport()
        );
        test.skip(
            !support.supported || support.engine !== 'frame-copy',
            `Frame-copy runtime unavailable: ${JSON.stringify(support)}`
        );
        // Without a sound device mpv deselects the audio track (see
        // embedded-mpv-track-language); every save resets the option.
        const saveSilently = async () => {
            await saveSettings(page);
            await page.evaluate(() =>
                window.electron.updateSettings({
                    embeddedMpvExtraOptions: 'ao=null',
                })
            );
        };
        await openSettings(page);
        await openSettingsSection(page, 'playback');
        await page.getByTestId('select-video-player').click();
        await page.getByTestId('embedded-mpv').click();
        await saveSilently();
        await goToDashboard(page);

        const fixture = await fetchXtreamSeriesFixture(request, credentials);
        const title = getXtreamTitle(fixture.items[0]);
        await addXtreamPortal(page, {
            ...credentials,
            name: 'Two Languages',
            serverUrl: `http://127.0.0.1:${(portal.address() as AddressInfo).port}`,
        });
        await waitForXtreamImportToFinish(page);
        await installEmbeddedMpvSessionCapture(app);

        const openSeries = async (): Promise<Locator> => {
            await openWorkspaceSection(page, 'Series');
            await clickCategoryByNameExact(page, fixture.categoryName);
            await clickGridListCardByTitle(page, title);
            const episodes = page.locator('.episode-card, .episode-list-item');
            await expect(episodes.nth(1)).toBeVisible({ timeout: 20_000 });
            return episodes;
        };
        const sessionCount = () =>
            page.evaluate(
                () =>
                    new Set(
                        (window.__packagedEmbeddedMpvSessions ?? []).map(
                            (session) => session.id
                        )
                    ).size
            );
        const audioLanguage = () =>
            page.evaluate(
                () =>
                    window.__packagedEmbeddedMpvSessions
                        ?.at(-1)
                        ?.audioTracks?.find((track) => track.selected)
                        ?.language ?? null
            );
        const stalled = page.locator('.embedded-mpv-player__stalled');
        const expectAudio = (language: string) =>
            expect(async () => {
                if (await stalled.isVisible()) {
                    await stalled
                        .getByRole('button', { name: 'Retry' })
                        .click();
                }
                expect(await audioLanguage()).toBe(language);
            }).toPass({ timeout: 30_000 });

        await (await openSeries()).first().click();
        await expectAudio('eng');
        await page.locator('.embedded-mpv-player__viewport').hover();
        await page.getByTestId('player-controls-settings-button').click();
        await page
            .getByTestId('player-settings-audio')
            .locator(
                '.player-settings__option:not(.player-settings__option--selected)'
            )
            .click();
        await expectAudio('ger');

        await openSettings(page);
        await openSettingsSection(page, 'playback');
        await page.getByTestId('select-player-audio-language').click();
        await page.getByRole('option', { name: 'English' }).click();
        await saveSilently();
        await goToDashboard(page);

        const before = await sessionCount();
        await (await openSeries()).nth(1).click();
        await expect.poll(sessionCount).toBeGreaterThan(before);
        await expectAudio('ger');
    } finally {
        await closeElectronApp(app);
        portal.closeAllConnections();
        portal.close();
        await media.close();
    }
});
