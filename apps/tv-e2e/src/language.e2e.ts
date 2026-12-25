import { expect, test } from '@playwright/test';
import { addSource, fillTvField, nav, start } from './helpers';

test('TV language changes on Save and survives a restart', async ({ page }) => {
    await start(page);
    await nav(page, 'Settings');
    await page.getByText('Appearance', { exact: true }).first().click();
    await page.locator('[data-focus="settings:language:value"]').click();
    await page.getByRole('option', { name: 'Deutsch' }).click();
    const settings = page.locator('[data-focus="nav:settings"]');
    await expect(settings).toContainText('Settings');
    await page.locator('[data-focus="settings:layout:save"]').click();
    await expect(settings).toContainText('Optionen');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await page.reload();
    await expect(settings).toContainText('Optionen');
});

test('TV language leaves names alone and picker search uses shown texts', async ({
    page,
}) => {
    await start(page);
    await page.route('**/xtream?**', async (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
        if (action === 'get_vod_categories')
            return route.fulfill({
                json: {
                    payload: Array.from({ length: 14 }, (_, i) => ({
                        category_id: String(i + 1),
                        category_name: i ? `Genre ${i}` : 'Series',
                    })),
                },
            });
        if (action !== 'get_vod_streams') return route.fallback();
        const response = await route.fetch();
        const body = await response.json();
        // Films named like texts of the app.
        body.payload.forEach((film: { name: string }, i: number) => {
            film.name = i ? 'Home · Settings' : 'Home';
        });
        await route.fulfill({ response, json: body });
    });
    await addSource(page, 'xtream');
    await page.evaluate(() =>
        window.localStorage.setItem('iptvnator-tv-language', 'de')
    );
    await page.reload();
    await expect(page.locator('[data-focus="nav:home"]')).toContainText(
        'Startseite'
    );
    await page.locator('[data-focus="nav:movies"]').click();
    await expect(page.locator('.catalog-count')).toHaveText(/^\d+ Titel$/);
    const names = page.locator('.poster-card strong');
    await expect(names.first()).toBeVisible();
    for (const name of await names.allTextContents())
        expect(['Home', 'Home · Settings']).toContain(name);

    await page.getByRole('combobox', { name: 'Kategorie' }).click();
    const options = page.getByRole('option');
    await expect(options.nth(1)).toHaveText('Series');
    await fillTvField(page.locator('.tv-picker-search input'), 'Alle Kat');
    await expect(options).toHaveText(['Alle Kategorien']);
    await page.keyboard.press('Escape');

    await page.locator('.poster-card').first().click();
    await expect(page.locator('.detail-hero h1')).toHaveText(
        /^Home( · Settings)?$/
    );
});
