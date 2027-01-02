import { expect, test } from '@playwright/test';
import { addSource, nav, start } from './helpers';

for (const viewport of [
    { width: 1920, height: 1080, closed: 64, open: 156, icon: 32, inset: 6 },
    { width: 1280, height: 720, closed: 60, open: 140, icon: 28, inset: 2 },
    { width: 900, height: 720, closed: 56, open: 136, icon: 28, inset: 2 },
])
    for (const legacy of [false, true])
        test(`expanded compact rail ${viewport.width} ${legacy ? 'legacy' : 'modern'}`, async ({
            page,
        }, info) => {
            await page.setViewportSize({
                width: viewport.width,
                height: viewport.height,
            });
            if (legacy)
                await page.addInitScript(() => {
                    const query = Document.prototype.querySelector;
                    Document.prototype.querySelector = function (
                        selector: string
                    ) {
                        if (selector.includes(':focus-within'))
                            throw new DOMException(
                                'Unsupported selector',
                                'SyntaxError'
                            );
                        return query.call(this, selector);
                    };
                });
            await start(page);
            await addSource(page, 'xtream', {
                name: 'Demo Xtream',
                username: 'marketing',
                password: 'marketing',
            });
            await nav(page, 'Movies');
            const rail = page.locator('aside');
            const main = page.locator('main');
            const row = page.locator('[data-focus="nav:series"]');
            const label = row.locator('.nav-label');
            const icon = row.locator('.nav-icon');
            const poster = page.locator('.poster-card').first();
            await expect(poster).toBeVisible();
            await poster.focus();
            await expect(label).toHaveCSS('opacity', '0');
            const closed = await row.boundingBox();
            expect(closed?.width).toBeGreaterThanOrEqual(48);
            expect(closed?.height).toBeGreaterThanOrEqual(48);
            const content = await main.boundingBox();
            await expect(rail).toHaveCSS('width', viewport.closed + 'px');
            await expect(icon).toHaveCSS('width', viewport.icon + 'px');
            await page.keyboard.press('ArrowDown');
            await row.focus();
            await expect(label).toHaveCSS('opacity', '1');
            await expect(rail).toHaveCSS('width', viewport.closed + 'px');
            await expect
                .poll(() =>
                    row.evaluate((el) => getComputedStyle(el, '::before').top)
                )
                .toBe(viewport.inset + 'px');
            expect(await row.boundingBox()).toEqual(closed);
            expect(await main.boundingBox()).toEqual(content);
            const labelSizes = await rail
                .locator(
                    'nav button:not([data-focus="nav:profile"]) .nav-label'
                )
                .evaluateAll((items) =>
                    items.map((el) => ({
                        text: el.textContent,
                        width: el.clientWidth,
                        scroll: el.scrollWidth,
                    }))
                );
            expect(labelSizes.filter((x) => x.scroll > x.width + 1)).toEqual(
                []
            );
            if (!closed) throw Error('missing hit target');
            await page.mouse.move(
                closed.x + closed.width / 2 - 2,
                closed.y + closed.height / 2 - 3
            );
            await page.mouse.move(
                closed.x + closed.width / 2,
                closed.y + closed.height / 2
            );
            await expect(rail).toHaveCSS('width', viewport.open + 'px');
            const opened = await row.boundingBox();
            expect(opened?.y).toBe(closed.y);
            expect(opened?.height).toBe(closed.height);
            expect(await main.boundingBox()).toEqual(content);
            await page.screenshot({
                path: info.outputPath('compact-open.png'),
            });
            await page.mouse.click(
                opened!.x + opened!.width - 8,
                opened!.y + opened!.height / 2
            );
            await expect(row).toHaveAttribute('aria-current', 'page');
            await expect(rail).toHaveCSS('width', viewport.closed + 'px');
            await expect(label).toHaveCSS('opacity', '0');
            console.log(
                JSON.stringify({
                    viewport: viewport.width,
                    legacy,
                    closed,
                    opened,
                    labelSizes,
                    plateInset: viewport.inset,
                })
            );
        });
