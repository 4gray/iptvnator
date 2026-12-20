import { expect, test } from '@playwright/test';
import { addSource, backend, fillTvField, nav, start } from './helpers';

const label = (name: string) => `nav [data-focus="nav:${name}"] .nav-label`;

test('the icon rail shows its labels only while the menu is in use', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    const poster = page.locator('.poster-grid .poster-card').first();
    await expect(poster).toBeVisible();

    // The rail keeps its width; the page starts right after it.
    const rail = await page.locator('aside').boundingBox();
    const main = await page.locator('main').boundingBox();
    expect(rail?.width).toBe(120);
    expect(main?.x).toBe(120);

    // Remote: focus in the menu opens the labels, leaving it hides them.
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('nav button:focus')).toHaveCount(1);
    await expect(page.locator(label('movies'))).toHaveCSS('opacity', '1');
    while (await page.locator('nav button:focus').count())
        await page.keyboard.press('ArrowRight');
    await expect(page.locator(label('movies'))).toHaveCSS('opacity', '0');

    // The open labels never take the pointer from the page underneath.
    await page.locator('nav [data-focus="nav:movies"]').focus();
    await expect(page.locator(label('movies'))).toHaveCSS('opacity', '1');
    const first = await poster.boundingBox();
    if (!first) throw new Error('No poster');
    expect(first.x).toBeLessThan(380);
    expect(
        await page.evaluate(
            ([x, y]) =>
                !!document.elementFromPoint(x, y)?.closest('.poster-card'),
            [first.x + 40, first.y + first.height / 2]
        )
    ).toBe(true);

    // Pointer: the labels follow the cursor, not the resting focus.
    await page.mouse.move(60, 500);
    await page.mouse.move(62, 520);
    await expect(page.locator(label('home'))).toHaveCSS('opacity', '1');
    await page.mouse.move(900, 900);
    await page.mouse.move(905, 905);
    await expect(page.locator(label('home'))).toHaveCSS('opacity', '0');
    // The gap above Sources holds no button, so focus stays on the page; the
    // labels still open under the cursor.
    await poster.focus();
    await page.mouse.move(60, 780);
    await page.mouse.move(61, 784);
    await expect(poster).toBeFocused();
    await expect(page.locator(label('home'))).toHaveCSS('opacity', '1');
});

test('a pointer can click anywhere on an open rail row', async ({ page }) => {
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await expect(
        page.locator('.poster-grid .poster-card').first()
    ).toBeVisible();
    const aside = page.locator('aside');
    const series = page.locator('nav [data-focus="nav:series"]');

    // Closed, the row is as wide as its icon and the page keeps the rest.
    await page.mouse.move(900, 900);
    await page.mouse.move(905, 905);
    expect((await aside.boundingBox())?.width).toBe(120);

    // Entering over the icons opens the rail to its full width.
    const icon = await series.boundingBox();
    if (!icon) throw new Error('No Series button');
    const y = icon.y + icon.height / 2;
    await page.mouse.move(58, y - 4);
    await page.mouse.move(60, y);
    await expect(page.locator(label('series'))).toHaveCSS('opacity', '1');
    expect((await aside.boundingBox())?.width).toBe(380);
    const row = await series.boundingBox();
    expect(row?.width).toBe(336);

    // The cursor travels along the label and the far end of the row: the
    // rail stays open and the row keeps focus.
    const text = await page.locator(label('series')).boundingBox();
    if (!text || !row) throw new Error('No Series label');
    await page.mouse.move(text.x + text.width / 2, y, { steps: 4 });
    await expect(page.locator(label('series'))).toHaveCSS('opacity', '1');
    await expect(series).toBeFocused();
    await page.mouse.move(row.x + row.width - 12, y, { steps: 4 });
    await expect(page.locator(label('series'))).toHaveCSS('opacity', '1');
    await expect(series).toBeFocused();

    // A click there opens the section and gives the page back at once.
    await page.mouse.click(row.x + row.width - 12, y);
    await expect(series).toHaveAttribute('aria-current', 'page');
    await expect(page.locator(label('series'))).toHaveCSS('opacity', '0');
    expect((await aside.boundingBox())?.width).toBe(120);
    // The next movement over the rail opens it again.
    await page.mouse.move(row.x + row.width - 20, y + 3);
    await expect(page.locator(label('series'))).toHaveCSS('opacity', '1');
    expect((await aside.boundingBox())?.width).toBe(380);
    // The gap between two rows belongs to the rail too.
    await page.mouse.move(text.x + 10, row.y + row.height + 4);
    await expect(page.locator(label('series'))).toHaveCSS('opacity', '1');
    await page.mouse.move(900, 900);
    await expect(page.locator(label('series'))).toHaveCSS('opacity', '0');
    expect((await aside.boundingBox())?.width).toBe(120);

    // One movement into the rail and a click at once: the rail still knows
    // its open width, so the cursor moving over the label area reopens it.
    await page.mouse.move(60, y);
    await expect(page.locator(label('series'))).toHaveCSS('opacity', '1');
    await page.mouse.down();
    await page.mouse.up();
    await expect(page.locator(label('series'))).toHaveCSS('opacity', '0');
    await page.mouse.move(text.x + 10, y + 2);
    await expect(page.locator(label('series'))).toHaveCSS('opacity', '1');
    expect((await aside.boundingBox())?.width).toBe(380);
});

test('the icon rail stays under the phone setup dialog', async ({ page }) => {
    await start(page);
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    await expect(page.locator('.connection-status')).toHaveText('Connected');
    await nav(page, 'Settings');
    await page
        .getByRole('button', { name: 'Set up from phone', exact: true })
        .click();
    await expect(page.locator('.phone-modal-backdrop')).toBeVisible();
    const home = await page
        .locator('nav [data-focus="nav:home"]')
        .boundingBox();
    if (!home) throw new Error('No Home button');
    expect(
        await page.evaluate(
            ([x, y]) => !!document.elementFromPoint(x, y)?.closest('aside'),
            [home.x + home.width / 2, home.y + home.height / 2]
        )
    ).toBe(false);
});
