import { expect, test } from '@playwright/test';
import { addSource, fillTvField, nav, start } from './helpers';

test('catalog filters sit in one row of filled controls and posters drop redundant labels', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await expect(page.locator('.poster-card').first()).toBeVisible();
    const controls = page.locator(
        '.catalog-filters input, .catalog-filters .tv-select'
    );
    await expect(controls).toHaveCount(3);
    const boxes = await controls.evaluateAll((elements) =>
        elements.map((element) => {
            const rect = element.getBoundingClientRect();
            return {
                top: Math.round(rect.top),
                height: Math.round(rect.height),
                width: Math.round(rect.width),
                border: getComputedStyle(element).borderTopColor,
            };
        })
    );
    expect(new Set(boxes.map((box) => box.top)).size).toBe(1);
    expect(new Set(boxes.map((box) => box.height)).size).toBe(1);
    for (const box of boxes) {
        expect(box.border).toBe('rgba(0, 0, 0, 0)');
        expect(box.width).toBeGreaterThan(150);
    }
    // Names stay for assistive technology; the controls show their own value.
    await expect(page.getByLabel('Search this source')).toHaveAttribute(
        'placeholder',
        'Search movies'
    );
    await expect(
        page.getByRole('combobox', { name: 'Category' })
    ).toContainText('All categories');
    await expect(page.getByRole('combobox', { name: 'Sort by' })).toBeVisible();
    // Focus still paints the light plate over the filled control.
    for (const control of await controls.all()) {
        await control.focus();
        await expect(control).toHaveCSS(
            'background-color',
            'rgb(242, 245, 250)'
        );
    }
    for (const label of await page.locator('.filter-label').all())
        expect((await label.boundingBox())!.width).toBeLessThanOrEqual(1);
    await expect(page.locator('.poster-card .poster-art small')).toHaveCount(0);
    await expect(page.getByText('From your source')).toHaveCount(0);

    await nav(page, 'Series');
    const seriesSearch = page.getByLabel('Search this source');
    await expect(seriesSearch).toBeVisible();
    await expect(seriesSearch).toHaveAttribute('placeholder', 'Search series');
    await expect(seriesSearch).toHaveAttribute('data-focus', 'catalog-search');
    await seriesSearch.focus();
    await expect(seriesSearch).toBeFocused();

    await nav(page, 'Search');
    await expect(page.getByText('Enter a title to search.')).toBeVisible();
    await expect(page.locator('.poster-card')).toHaveCount(0);
    await fillTvField(page.getByLabel('Search this source'), 'star');
    // Search mixes kinds, so its cards keep the badge.
    await expect(page.locator('.poster-card').first()).toBeVisible();
    await expect(
        page.locator('.poster-card .poster-art small').first()
    ).toBeVisible();
});

test('a detail page with its own backdrop does not repeat the poster', async ({
    page,
}) => {
    await start(page);
    // The marketing catalog serves its artwork from the local mock.
    await addSource(page, 'xtream', {
        username: 'marketing',
        password: 'marketing',
    });
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await expect(page.locator('.detail-hero h1')).toBeVisible();
    await expect(page.locator('.page-backdrop img')).toBeVisible();
    await expect(page.locator('.detail-poster')).toBeHidden();
    await expect(page.locator('.detail-poster img')).toHaveAttribute(
        'src',
        /.+/
    );
});

test('a detail page keeps its poster when the backdrop fails to load', async ({
    page,
}) => {
    await start(page);
    await page.route('**/assets/marketing/backdrop/**', (route) =>
        route.abort()
    );
    await addSource(page, 'xtream', {
        username: 'marketing',
        password: 'marketing',
    });
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await expect(page.locator('.detail-hero h1')).toBeVisible();
    await expect(page.locator('.page-backdrop img')).toBeHidden();
    await expect(page.locator('.detail-poster img')).toBeVisible();
});
