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
    const y = icon.y + icon.height / 2;
    await page.mouse.move(60, y - 4);
    await page.mouse.move(62, y);
    await expect(root).toHaveClass(/tv-pointer/);
    await expect(aside).toHaveClass(/rail-open/);
    await expect(series).toBeFocused();
    await expect(label).toHaveCSS('opacity', '1');
    await expect.poll(shade).toBe('1');
    await expect.poll(wordmark).toBe('1');
    const row = await series.boundingBox();
    if (!row) throw new Error('No open Series row');
    await expect.poll(plateWidth).toBeCloseTo(row.width, 0);

    await page.mouse.click(row.x + row.width - 12, y);
    await expect(series).toHaveAttribute('aria-current', 'page');
    // Restore focus after MainRail's class prop has committed the closed state.
    // The legacy focus tracker re-applies its ancestor class on focusin.
    await page.locator('.poster-card').first().focus();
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
});
