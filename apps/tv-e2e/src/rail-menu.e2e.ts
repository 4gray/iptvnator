import { expect, test } from '@playwright/test';
import { addSource, nav, start } from './helpers';

test('TV Left on the first card opens the menu and Right returns to the card', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Home');
    const cards = page.locator('.rail').last().locator('button');
    const home = page.locator('[data-focus="nav:home"]');
    await cards.nth(1).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(cards.first()).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(home).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(cards.first()).toBeFocused();

    // Holding Left stops at the first card.
    await cards.nth(1).focus();
    await page.keyboard.down('ArrowLeft');
    for (let press = 0; press < 5; press++) {
        await page.waitForTimeout(90);
        await page.keyboard.down('ArrowLeft');
    }
    await page.keyboard.up('ArrowLeft');
    await expect(cards.first()).toBeFocused();

    // Another page never sends focus back to the old card.
    await page.keyboard.press('ArrowLeft');
    await expect(home).toBeFocused();
    await nav(page, 'Movies');
    await page.locator('[data-focus="nav:movies"]').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('main :focus')).toHaveCount(1);
});
