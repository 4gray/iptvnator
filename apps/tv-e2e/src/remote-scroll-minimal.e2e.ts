import { expect, test } from '@playwright/test';
import { addSource, nav, start } from './helpers';

test('visible remote targets do not snap Home rails or move the page header', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1920, height: 1700 });
    await start(page);
    await addSource(page, 'xtream', {
        username: 'marketing',
        password: 'marketing',
    });
    await nav(page, 'Home');
    const rows = page.locator('.home-rows');
    const first = rows
        .locator('section')
        .nth(0)
        .locator('.poster-card')
        .first();
    const second = rows
        .locator('section')
        .nth(1)
        .locator('.poster-card')
        .first();
    await expect(first).toBeVisible();
    await expect(second).toBeVisible();
    await first.focus();
    await rows.evaluate((e) => {
        e.scrollTop = 0;
    });
    const geometry = await second.evaluate((card) => {
        const pane = card.closest('.home-rows')!;
        const a = card.getBoundingClientRect(),
            b = pane.getBoundingClientRect();
        return {
            top: a.top,
            bottom: a.bottom,
            paneTop: b.top,
            paneBottom: b.bottom,
        };
    });
    expect(geometry.top).toBeGreaterThanOrEqual(geometry.paneTop);
    expect(geometry.bottom).toBeLessThanOrEqual(geometry.paneBottom);
    // Reproduce the installed section-snap statement against this same DOM.
    // Both cards already fit; old code still scrolls to the section offset.
    const baselineSnap = await rows.evaluate((pane) => {
        const section = pane.querySelectorAll<HTMLElement>('section')[1];
        const saved = pane.scrollTop;
        pane.scrollTop = section.offsetTop;
        const moved = pane.scrollTop;
        pane.scrollTop = saved;
        return moved;
    });
    expect(baselineSnap).toBeGreaterThan(0);
    const before = await rows.evaluate((e) => e.scrollTop);
    await page.keyboard.press('ArrowDown');
    await expect(second).toBeFocused();
    expect(await rows.evaluate((e) => e.scrollTop)).toBe(before);
    expect(await page.locator('main').evaluate((e) => e.scrollTop)).toBe(0);
    await page.keyboard.press('ArrowRight');
    await expect(
        rows.locator('section').nth(1).locator('.poster-card').nth(1)
    ).toBeFocused();
    expect(await rows.evaluate((e) => e.scrollTop)).toBe(before);
    console.log('fully visible Home row retains scroll', {
        before,
        after: await rows.evaluate((e) => e.scrollTop),
        geometry,
        baselineSnap,
    });
});

test('virtual catalogue moves only a clipped edge and never scrolls visible siblings', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1920, height: 720 });
    await start(page);
    await addSource(page, 'xtream', {
        username: 'marketing',
        password: 'marketing',
    });
    await nav(page, 'Movies');
    const cards = page.locator('.poster-grid .poster-card');
    await expect(cards.first()).toBeVisible();
    await cards.first().focus();
    await page.locator('main').evaluate((e) => {
        e.scrollTop = 0;
    });
    const before = await page.locator('main').evaluate((e) => e.scrollTop);
    await page.keyboard.press('ArrowRight');
    await expect(cards.nth(1)).toBeFocused();
    expect(await page.locator('main').evaluate((e) => e.scrollTop)).toBe(
        before
    );
    const current = await cards
        .nth(1)
        .evaluate((e) => e.getBoundingClientRect().top);
    const next = await cards.evaluateAll(
        (elements, top) =>
            elements.findIndex(
                (e) => e.getBoundingClientRect().top > top + 100
            ) + 1,
        current
    );
    expect(next).toBeGreaterThan(1);
    const delta = await cards
        .nth(next)
        .evaluate((e) =>
            Math.max(
                0,
                e.getBoundingClientRect().bottom -
                    document.querySelector('main')!.getBoundingClientRect()
                        .bottom
            )
        );
    expect(delta).toBeGreaterThan(0);
    await page.keyboard.press('ArrowDown');
    await expect(cards.nth(next)).toBeFocused();
    const scroll = await page.locator('main').evaluate((e) => e.scrollTop);
    expect(scroll).toBeLessThanOrEqual(delta + 24);
    console.log('virtual grid minimal scroll', { before, delta, scroll });
});
