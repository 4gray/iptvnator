import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { workspaceRoot } from '@nx/devkit';
import { addSource, nav, start } from './helpers';

async function geometry(page: Page) {
    return page.evaluate(() => {
        const aside = document.querySelector('aside')!;
        const main = document.querySelector('main')!;
        const h = document.querySelector('.home-rows h2')!;
        const card = document.querySelector(
            '.home-rows [data-tv-horizontal] button'
        )!;
        const edge = aside.getBoundingClientRect().right;
        return {
            rail: edge,
            main: main.getBoundingClientRect().left,
            heading: h.getBoundingClientRect().left - edge,
            card: card.getBoundingClientRect().left - edge,
            padding: parseFloat(getComputedStyle(main).paddingLeft),
        };
    });
}
for (const viewport of [
    { width: 1920, height: 1080, rail: 64, old: 64, safe: 64 },
    { width: 1280, height: 720, rail: 60, old: 35, safe: 35 },
    { width: 900, height: 720, rail: 56, old: 24, safe: 35 },
])
    for (const legacy of [false, true])
        test(`compact content gutter ${viewport.width} ${legacy ? 'legacy flex' : 'grid'}`, async ({
            page,
        }, info) => {
            await page.setViewportSize({
                width: viewport.width,
                height: viewport.height,
            });
            await start(page);
            if (legacy) {
                const css = readFileSync(
                    resolve(workspaceRoot, 'apps/tv/src/legacy-layout.css'),
                    'utf8'
                );
                await page.addStyleTag({
                    content: css.replace(
                        /@supports not \(display: grid\)/g,
                        '@supports (display: grid)'
                    ),
                });
            }
            await addSource(page, 'xtream', {
                username: 'marketing',
                password: 'marketing',
            });
            await nav(page, 'Home');
            const card = page
                .locator('.home-rows [data-tv-horizontal] button')
                .first();
            await expect(card).toBeVisible();
            await page.locator('[data-focus="nav:home"]').focus();
            // Reapply the exact former geometry declarations to the same fixture DOM.
            const baseline = await page.addStyleTag({
                content: `
        main.home-page { padding-left: ${viewport.old}px; }
        .home-page > .home-rows { margin-left:-${viewport.safe}px; padding-left:${viewport.safe}px; }
        main .horizontal-rail { padding-left:48px; margin-left:${viewport.width <= 1400 ? 0 : -48}px; }
    `,
            });
            const before = await geometry(page);
            await baseline.evaluate((el) => el.parentNode?.removeChild(el));
            const after = await geometry(page);
            expect(after.rail).toBe(viewport.rail);
            expect(after.main).toBe(viewport.rail);
            expect(after.padding).toBe(16);
            expect(after.heading).toBeCloseTo(16, 0);
            expect(after.card).toBeCloseTo(16, 0);
            expect(after.heading).toBeLessThan(before.heading);
            expect(after.card).toBeLessThan(before.card);
            await card.focus();
            await expect
                .poll(async () => (await card.boundingBox())!.x)
                .toBeGreaterThanOrEqual(viewport.rail - 1);
            await page.keyboard.press('ArrowLeft');
            await expect(page.locator('[data-focus="nav:home"]')).toBeFocused();
            await page.mouse.move(viewport.width - 20, viewport.height - 20);
            await page.mouse.move(viewport.width - 18, viewport.height - 18);
            await expect(page.locator('aside')).toHaveCSS(
                'width',
                viewport.rail + 'px'
            );
            await page.screenshot({
                path: info.outputPath('compact-gutter-home.png'),
            });
            // A left arrow cannot consume or paint over the first title at rest.
            // Once scrolled, the full pointer arrow remains clickable.
            const shelf = page
                .locator('.home-rows [data-tv-horizontal]')
                .first();
            const leftArrow = shelf.locator('..').locator('.rail-arrow-left');
            if (await leftArrow.count()) {
                await expect(leftArrow).toBeDisabled();
                await expect(leftArrow).toHaveCSS('opacity', '0');
                await shelf.evaluate((el) => {
                    el.scrollLeft = el.scrollWidth;
                });
                await expect(leftArrow).toBeEnabled();
                const scrolled = await shelf.evaluate((el) => el.scrollLeft);
                await leftArrow.click();
                await expect
                    .poll(() => shelf.evaluate((el) => el.scrollLeft))
                    .toBeLessThan(scrolled);
            }
            await nav(page, 'TV');
            await expect(page.locator('.live-category').first()).toBeVisible();
            await expect(page.locator('main')).toHaveCSS(
                'padding-left',
                '16px'
            );
            await nav(page, 'Movies');
            const poster = page.locator('.poster-card').first();
            await expect(poster).toBeVisible();
            await expect(page.locator('main')).toHaveCSS(
                'padding-left',
                '12px'
            );
            await expect
                .poll(async () => (await poster.boundingBox())!.x)
                .toBeGreaterThanOrEqual(viewport.rail + 11);
            await poster.focus();
            await expect
                .poll(async () => (await poster.boundingBox())!.x)
                .toBeGreaterThanOrEqual(viewport.rail - 1);
            await page.keyboard.press('ArrowLeft');
            await expect(page.locator('[data-focus="nav:home"]')).toBeFocused();
            console.log(
                JSON.stringify({
                    viewport: viewport.width,
                    legacy,
                    before,
                    after,
                })
            );
        });
