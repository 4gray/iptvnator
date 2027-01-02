import {
    closeElectronApp,
    createMutableTextServer,
    defaultXtreamPassword,
    defaultXtreamUsername,
    expect,
    launchElectronApp,
    openAddPlaylistDialog,
    openSources,
    resetMockServers,
    restartElectronApp,
    sourceRowByTitle,
    stalkerMockServer,
    test,
    waitForXtreamCatalog,
    xtreamMockServer,
} from './electron-test-fixtures';

/**
 * A pasted list goes through the main process for every check and is stored
 * in SQLite without opening a source. The web counterpart, with the repeated
 * paste, is in `add-source-forms.e2e.ts` of web-e2e.
 */
test('adds the working sources of a pasted list and keeps them after a restart', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(120_000);
    await resetMockServers(request, ['xtream', 'stalker']);
    const playlists = await createMutableTextServer(
        `#EXTM3U
#EXTINF:-1 group-title="News",Listed Channel
https://streams.example.test/listed.m3u8
`,
        {
            contentType: 'application/vnd.apple.mpegurl',
            resourcePath: '/listed.m3u',
        }
    );
    const account = (username: string, password: string) =>
        `${xtreamMockServer}/get.php?username=${username}&password=${password}`;
    const xtreamTitle = `localhost · ${defaultXtreamUsername}`;
    let app = await launchElectronApp(dataDir);
    try {
        let page = app.mainWindow;
        await openAddPlaylistDialog(page);
        const dialog = page.getByRole('dialog');
        await dialog
            .locator('[data-test-id="auto-detect-textarea"]')
            .fill(
                [
                    account(defaultXtreamUsername, defaultXtreamPassword),
                    account('inactive', 'inactive'),
                    `${stalkerMockServer}/portal.php 00:1A:79:00:00:01`,
                    playlists.resourceUrl,
                    'http://localhost:9/nobody-home.m3u',
                ].join('\n')
            );
        await dialog.locator('[data-test-id="source-list-check"]').click();

        await expect(
            dialog.locator('[data-test-id="source-list-summary"]')
        ).toHaveText('3 of 5 work', { timeout: 30_000 });
        const rows = dialog.locator('[data-test-id="source-list-row"]');
        await expect(rows.nth(1)).toContainText('Login not accepted');
        await expect(rows.nth(3)).toContainText('1 channel');
        await expect(rows.nth(4)).toContainText('Server did not answer');
        // A link without a playlist has nothing to store.
        await expect(rows.nth(4).getByRole('checkbox')).toBeDisabled();

        await dialog.locator('[data-test-id="source-list-add"]').click();
        await expect(
            dialog.locator('[data-test-id="source-list-added"]')
        ).toHaveText('3 sources added');
        await dialog.locator('[data-test-id="source-list-done"]').click();
        await expect(dialog).toBeHidden();

        app = await restartElectronApp(app, dataDir);
        page = app.mainWindow;
        await openSources(page);
        await expect(
            sourceRowByTitle(page, 'localhost · 00:00:01')
        ).toBeVisible();
        await sourceRowByTitle(page, xtreamTitle).click();
        await waitForXtreamCatalog(page);
    } finally {
        await closeElectronApp(app);
        await playlists.close();
    }
});
