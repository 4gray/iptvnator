import {
    addStalkerPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    setSwitch,
    test,
} from './electron-test-fixtures';

test('@electron @stalker a finished local copy gives the movie list its genre bar', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['stalker']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;

    try {
        await openSettings(page);
        await openSettingsSection(page, 'labs');
        await setSwitch(
            page.getByTestId('labs-stalkerCatalog-toggle').getByRole('switch'),
            true
        );

        // The marketing portal: synthetic movies with film genres.
        await addStalkerPortal(page, {
            name: 'Synthetic Stalker Genres',
            macAddress: '00:1A:79:00:00:07',
        });
        const cards = page.locator('app-grid-list mat-card');
        await expect(cards.first()).toBeVisible();
        const bar = page.locator('app-catalog-genre-bar');
        const playlistId = new URL(page.url()).pathname.match(
            /stalker\/([^/]+)/
        )?.[1] as string;

        await page
            .locator('[data-test-id="catalog-sync-indicator"]')
            .first()
            .click();
        await page.locator('[data-test-id="catalog-sync-action"]').click();
        await page.keyboard.press('Escape');
        await expect
            .poll(
                () =>
                    page.evaluate(async (id) => {
                        const states =
                            await window.electron.dbGetStalkerCatalogState(id);
                        return states.find(({ type }) => type === 'vod')
                            ?.completedAt;
                    }, playlistId),
                { timeout: 30_000 }
            )
            .toBeTruthy();

        // The mock portal sends no dates, so it answers "Newest" itself and
        // there is no bar; the copy answers the order by name.
        await expect(bar).toHaveCount(0);
        await page.locator('app-category-content-view .refine-action').click();
        await page.getByRole('menuitemradio', { name: /A-Z/ }).click();
        await page.keyboard.press('Escape');
        await expect(
            bar.locator('[data-testid=\"genre-chip-all\"]')
        ).toBeVisible();

        const drama = bar.locator('[data-testid=\"genre-chip-drama\"]');
        const count = Number(
            await drama.locator('.genre-chip__count').textContent()
        );
        expect(count).toBeGreaterThan(0);
        const subtitle = page.locator('.category-subtitle');
        const total = await subtitle.textContent();
        await drama.click();
        await expect(drama).toHaveAttribute('aria-pressed', 'true');
        await expect(subtitle).toContainText(
            new RegExp(`(^|\\D)${count} items?`)
        );
        await expect(cards).toHaveCount(count);

        await drama.click();
        await expect(subtitle).toHaveText(total ?? '');
    } finally {
        await closeElectronApp(app);
    }
});
