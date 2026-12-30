import { expect, test } from '@playwright/test';
import { addSource, nav, start } from './helpers';

test('vertical remote moves stay in the owning page, skip same-band and hidden targets, and stop at edges', async ({
    page,
}) => {
    await start(page);
    await page.evaluate(() => {
        // Synthetic spatial fixture on the real app's keyboard listener. The
        // real sidebar remains in place as the tempting but invalid target.
        const main = document.querySelector('main')!;
        for (const child of Array.from(main.children))
            (child as HTMLElement).hidden = true;
        const fixture = document.createElement('div');
        fixture.style.cssText = 'position:relative;width:900px;height:700px;';
        const button = (
            id: string,
            left: number,
            top: number,
            height: number
        ) => {
            const target = document.createElement('button');
            target.dataset.focus = id;
            target.textContent = id;
            target.style.cssText = `position:absolute;left:${left}px;top:${top}px;width:140px;height:${height}px;min-height:0;`;
            fixture.appendChild(target);
            return target;
        };
        button('fixture-top', 12, 100, 40);
        button('fixture-same-band', 180, 100, 80);
        button('fixture-hidden', 12, 200, 40).style.visibility = 'hidden';
        button('fixture-bottom', 520, 320, 60);
        main.appendChild(fixture);
    });
    const top = page.locator('[data-focus="fixture-top"]');
    const bottom = page.locator('[data-focus="fixture-bottom"]');
    await top.focus();
    await page.keyboard.press('ArrowUp');
    await expect(top).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(bottom).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(bottom).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(page.locator('main :focus')).toHaveCount(1);
    await expect(page.locator('aside :focus')).toHaveCount(0);
    await top.focus();
    await page.keyboard.press('ArrowLeft');
    const navHome = page.locator('[data-focus="nav:home"]');
    await expect(navHome).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('[data-focus="nav:live"]')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(navHome).toBeFocused();
    // A refresh may remove the focused card before the next remote key.
    await bottom.focus();
    await bottom.evaluate((element) => element.remove());
    await page.keyboard.press('ArrowUp');
    await expect(page.locator('main :focus')).toHaveCount(1);
    await expect(page.locator('aside :focus')).toHaveCount(0);
});

test('catalogue and Favorites header buttons reach page controls and content without sidebar jumps', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    const source = page.locator('[data-focus="source-picker"]');
    const cards = page.locator('.poster-grid .poster-card');
    await expect(cards.first()).toBeVisible();
    await source.focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('main :focus')).toHaveCount(1);
    await expect(source).not.toBeFocused();
    await cards.first().focus();
    await page.keyboard.press('ArrowUp');
    await expect(page.locator('main :focus')).toHaveCount(1);
    await expect(cards.first()).not.toBeFocused();
    await cards.first().click();
    await page.locator('[data-focus="favorite"]').click();
    await nav(page, 'Favorites');
    const type = page.locator('[data-focus="favorites:movie"]');
    const saved = page.locator('.poster-card').first();
    await expect(saved).toBeVisible();
    await type.focus();
    await page.keyboard.press('ArrowDown');
    await expect(saved).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(saved).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(type).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(page.locator('main :focus')).toHaveCount(1);
    await page.keyboard.press('ArrowUp');
    await expect(page.locator('main :focus')).toHaveCount(1);
    await saved.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('[data-focus="nav:home"]')).toBeFocused();
});

test('Live vertical navigation moves between the first channel and its search field', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'TV');
    const channel = page.locator('.channel').first();
    const search = page.locator('[data-focus="live-search"]');
    await expect(channel).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(search).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(channel).toBeFocused();
    await expect(page.locator('video[src], video source')).toHaveCount(0);
});

test('Home hero and rows accept vertical remote traversal without leaving the page', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream', {
        username: 'marketing',
        password: 'marketing',
    });
    await nav(page, 'Home');
    const hero = page.locator('[data-focus="hero"]');
    await hero.focus();
    await page.keyboard.press('ArrowUp');
    await expect(page.locator('main :focus')).toHaveCount(1);
    await hero.focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('.home-rows .rail :focus')).toHaveCount(1);
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('.home-rows .rail :focus')).toHaveCount(1);
    await page.keyboard.press('ArrowUp');
    await expect(page.locator('main :focus')).toHaveCount(1);
});
