import { expect, test } from '@playwright/test';
import { addSource, nav, start } from './helpers';

test('legacy pointer selection closes the focused rail and remote focus still opens it', async ({
    page,
}) => {
    await page.addInitScript(() => {
        const query = Document.prototype.querySelector;
        Document.prototype.querySelector = function (selector: string) {
            if (selector.includes(':focus-within'))
                throw new DOMException('Unsupported selector', 'SyntaxError');
            return query.call(this, selector);
        };
    });
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Movies');

    const root = page.locator('html');
    const aside = page.locator('aside');
    const series = page.locator('[data-focus="nav:series"]');
    const label = series.locator('.nav-label');
    const shade = () =>
        aside.evaluate((el) => getComputedStyle(el, '::before').opacity);
    const wordmark = () =>
        page
            .locator('.wordmark')
            .evaluate((el) => getComputedStyle(el, '::after').opacity);
    const plateWidth = () =>
        series.evaluate((el) =>
            Number.parseFloat(getComputedStyle(el, '::before').width)
        );

    await expect(root).toHaveClass(/tv-legacy-focus/);
    const icon = await series.boundingBox();
    if (!icon) throw new Error('No Series button');
    expect(icon.width).toBeGreaterThanOrEqual(48);
    expect(icon.height).toBeGreaterThanOrEqual(48);
    const y = icon.y + icon.height / 2;
    const x = icon.x + icon.width / 2;
    await page.mouse.move(x - 2, y - 4);
    await page.mouse.move(x, y);
    await expect(root).toHaveClass(/tv-pointer/);
    await expect(aside).toHaveClass(/rail-open/);
    await expect(series).toBeFocused();
    await expect(label).toHaveCSS('opacity', '1');
    await expect.poll(shade).toBe('1');
    await expect.poll(wordmark).toBe('1');
    const row = await series.boundingBox();
    if (!row) throw new Error('No open Series row');
    await expect.poll(plateWidth).toBeCloseTo(row.width, 0);
    await expect(aside).toHaveCSS('width', '176px');
    await expect
        .poll(() =>
            aside.evaluate((el) => getComputedStyle(el, '::before').width)
        )
        .toBe('188px');
    for (const item of await aside
        .locator('nav button:not([data-focus="nav:profile"]) .nav-label')
        .all()) {
        await expect
            .poll(() =>
                item.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
            )
            .toBe(true);
    }

    await page.mouse.click(row.x + row.width - 12, y);
    await expect(series).toHaveAttribute('aria-current', 'page');
    // Closing the rail replaces its class; the next focus move, even inside
    // the rail, restores the ancestor class.
    await page.locator('[data-focus="nav:movies"]').focus();
    await series.focus();
    await expect(series).toBeFocused();
    await expect(aside).toHaveClass(/tv-focus-within/);
    await expect(aside).not.toHaveClass(/rail-open/);
    await expect(root).toHaveClass(/tv-pointer/);
    await expect(label).toHaveCSS('opacity', '0');
    await expect.poll(shade).toBe('0');
    await expect.poll(wordmark).toBe('0');
    const closed = await series.boundingBox();
    if (!closed) throw new Error('No closed Series row');
    await expect.poll(plateWidth).toBeCloseTo(closed.width, 0);
    await expect(aside).toHaveCSS('width', '64px');
    await expect(page.locator('main')).toHaveCSS('margin-left', '64px');
    await page.screenshot({
        path: test.info().outputPath('legacy-pointer-rail-closed.png'),
    });

    // The next remote key returns to focus-driven expansion without moving
    // the rail box or relying on a modern :focus-within selector.
    await page.keyboard.press('ArrowDown');
    await expect(root).not.toHaveClass(/tv-pointer/);
    await expect(aside).toHaveClass(/tv-focus-within/);
    await expect(aside).not.toHaveClass(/rail-open/);
    await expect(label).toHaveCSS('opacity', '1');
    await expect.poll(shade).toBe('1');
    await expect.poll(wordmark).toBe('1');
    await expect.poll(plateWidth).toBeCloseTo(row.width, 0);
    await expect(aside).toHaveCSS('width', '64px');
    await expect(page.locator('main')).toHaveCSS('margin-left', '64px');
    await expect
        .poll(() =>
            aside.evaluate((el) => getComputedStyle(el, '::before').width)
        )
        .toBe('188px');
});
