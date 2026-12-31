import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { workspaceRoot } from '@nx/devkit';
import { addSource, fillTvField, nav, start } from './helpers';

async function catalog(
    page: Page,
    width: number,
    height: number,
    flex: boolean
) {
    await page.setViewportSize({ width, height });
    await start(page);
    if (flex) {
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
    await nav(page, 'Movies');
    await expect(page.locator('.poster-card').first()).toBeVisible();
    await expect(page.locator('.poster-grid')).toHaveCSS(
        'display',
        flex ? 'flex' : 'grid'
    );
    await expect
        .poll(() =>
            page
                .locator('.poster-art img')
                .first()
                .evaluate((image: HTMLImageElement) => image.naturalWidth)
        )
        .toBeGreaterThan(0);
    await page.keyboard.press('ArrowDown');
    await page.locator('[data-focus="nav:movies"]').focus();
    await page.locator('.poster-card').first().focus();
    // Move focus outside the cards before measuring the unscaled layout.
    await page.getByRole('combobox', { name: 'Category' }).focus();
    // Wait for the first card's 150ms focus-out transform before measuring.
    await expect(page.locator('.poster-card').first()).toHaveCSS(
        'transform',
        'none'
    );
}

async function geometry(page: Page) {
    return page.locator('.poster-grid').evaluate((grid) => {
        const main = grid.closest('main') as HTMLElement;
        const cards = Array.from(grid.children) as HTMLElement[];
        const firstRow = cards.filter(
            (card) => card.offsetTop === cards[0].offsetTop
        );
        const boxes = firstRow.map((item) => item.getBoundingClientRect());
        const viewport = main.getBoundingClientRect();
        const filters = Array.from(
            document.querySelectorAll(
                '.catalog-filters input, .catalog-filters .tv-select'
            )
        ).map((input) => input.getBoundingClientRect());
        return {
            columns: boxes.length,
            left: boxes[0].left - viewport.left,
            right:
                viewport.left +
                main.clientWidth -
                boxes[boxes.length - 1].right,
            gaps: boxes.slice(1).map((box, i) => box.left - boxes[i].right),
            verticalGap:
                cards[firstRow.length].getBoundingClientRect().top -
                boxes[0].bottom,
            filterRows: new Set(filters.map((box) => Math.round(box.top))).size,
            filterWidths: filters.map((box) => box.width),
            filterLeft: filters[0].left - viewport.left,
            filterRight:
                viewport.left +
                main.clientWidth -
                filters[filters.length - 1].right,
        };
    });
}

for (const viewport of [
    { width: 1920, height: 1080, columns: 7, gap: 24, filterRows: 1 },
    { width: 1280, height: 720, columns: 5, gap: 24, filterRows: 1 },
    { width: 800, height: 720, columns: 3, gap: 16, filterRows: 2 },
]) {
    for (const flex of [false, true]) {
        test(
            'catalogue density ' +
                viewport.width +
                (flex ? ' legacy flex' : ' grid'),
            async ({ page }, testInfo) => {
                await catalog(page, viewport.width, viewport.height, flex);
                const g = await geometry(page);
                expect(g.columns).toBe(viewport.columns);
                expect(g.left).toBeCloseTo(12, 0);
                expect(g.right).toBeGreaterThanOrEqual(11);
                expect(g.right).toBeLessThanOrEqual(
                    12 + (flex ? viewport.columns + 1 : 1)
                );
                for (const gap of g.gaps)
                    expect(gap).toBeCloseTo(viewport.gap, 0);
                expect(g.verticalGap).toBeCloseTo(24, 0);
                expect(g.filterRows).toBe(viewport.filterRows);
                expect(
                    Math.max(...g.filterWidths) - Math.min(...g.filterWidths)
                ).toBeLessThanOrEqual(1);
                expect(g.filterLeft).toBeCloseTo(12, 0);
                if (viewport.filterRows === 1)
                    expect(g.filterRight).toBeCloseTo(12, 0);

                const cards = page.locator('.poster-card');
                const first = cards.first();
                await expect(first.locator('.muted')).toHaveCSS('width', '1px');
                const title = await first.locator('strong').innerText();
                expect(title.trim()).not.toBe('');
                await expect(first).toHaveAccessibleName(
                    new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
                );
                // The focus lift cannot clip at either catalogue edge.
                await first.focus();
                const left = await first.boundingBox();
                const rail = await page.locator('aside').boundingBox();
                if (!left || !rail) throw new Error('Missing focus geometry');
                expect(left.x).toBeGreaterThanOrEqual(rail.x + rail.width - 1);
                await page.keyboard.press('ArrowRight');
                await expect(cards.nth(1)).toBeFocused();
                await page.keyboard.press('ArrowDown');
                await expect(cards.nth(viewport.columns + 1)).toBeFocused();
                const end = cards.nth(viewport.columns - 1);
                await end.focus();
                const right = await end.boundingBox();
                if (!right) throw new Error('Missing edge card');
                expect(right.x + right.width).toBeLessThanOrEqual(
                    viewport.width + 1
                );
                await first.focus();
                await page.screenshot({
                    path: testInfo.outputPath('catalogue-density.png'),
                });

                await nav(page, 'Search');
                await fillTvField(page.getByLabel('Search this source'), 'the');
                await expect(
                    page.locator('.poster-card .poster-art small').first()
                ).toBeVisible();
            }
        );
    }
}
