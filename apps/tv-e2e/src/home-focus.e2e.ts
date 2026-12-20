import { expect, test } from '@playwright/test';
import { addSource, nav, start } from './helpers';

test('the Home hero stays put and follows the card in focus on any rail', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream', {
        username: 'marketing',
        password: 'marketing',
    });
    await nav(page, 'Home');
    const heading = page.locator('.hero h1');
    const films = page.locator('.rail').first().locator('.poster-card');
    await expect(films.nth(2)).toBeVisible();
    const top = (await page.locator('.hero').boundingBox())?.y;

    await films.first().focus();
    for (const index of [1, 2]) {
        await page.keyboard.press('ArrowRight');
        await expect(films.nth(index)).toBeFocused();
        await expect(heading).toHaveText(
            (await films.nth(index).locator('strong').innerText()).trim()
        );
    }
    await expect(page.locator('.hero .eyebrow')).toHaveText('Film');

    // The next rail scrolls up under the hero; the page itself never scrolls.
    await page.keyboard.press('ArrowDown');
    const focused = page.locator('.rail :focus');
    await expect(focused).toHaveCount(1);
    await expect(focused).toBeInViewport({ ratio: 1 });
    await expect(heading).toHaveText(
        (await focused.locator('strong').innerText()).trim()
    );
    await expect(page.locator('.hero .eyebrow')).toHaveText('Series');
    expect(
        await page.locator('.home-rows').evaluate((rows) => rows.scrollTop)
    ).toBeGreaterThan(0);
    expect(await page.locator('main').evaluate((main) => main.scrollTop)).toBe(
        0
    );
    expect((await page.locator('.hero').boundingBox())?.y).toBe(top);

    // Up returns through the rails to the hero's own action.
    await page.keyboard.press('ArrowUp');
    await expect(page.locator('.rail .poster-card:focus')).toHaveCount(1);
    await page.keyboard.press('ArrowUp');
    await expect(page.locator('[data-focus="hero"]')).toBeFocused();
});

test('the hero acts on the card just left and Home returns to its scrolled rows', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream', {
        username: 'marketing',
        password: 'marketing',
    });
    await nav(page, 'Home');
    const heading = page.locator('.hero h1');
    const films = page.locator('.rail').first().locator('.poster-card');
    await films.first().focus();
    const first = (await films.first().locator('strong').innerText()).trim();
    await expect(heading).toHaveText(first);

    // Right, Up and OK faster than the hero's own switch.
    const second = (await films.nth(1).locator('strong').innerText()).trim();
    await page.evaluate(async () => {
        for (const key of ['ArrowRight', 'ArrowUp'])
            document.activeElement?.dispatchEvent(
                new KeyboardEvent('keydown', { key, bubbles: true })
            );
        // The next key is a task of its own, as on a remote.
        await new Promise((resolve) => setTimeout(resolve, 0));
        const focused = document.activeElement as HTMLElement;
        if (focused.dataset.focus !== 'hero') throw Error('Hero not focused');
        focused.click();
    });
    await expect(page.locator('.detail-hero h1')).toHaveText(second);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-focus="hero"]')).toBeFocused();
    await expect(heading).toHaveText(second);

    // Rows scrolled by the wheel, with focus still on the hero, are restored.
    const rows = page.locator('.home-rows');
    await rows.evaluate((element) => (element.scrollTop = 300));
    const scroll = await rows.evaluate((element) => element.scrollTop);
    expect(scroll).toBeGreaterThan(0);
    await page.keyboard.press('Enter');
    await expect(page.locator('.detail-hero h1')).toHaveText(second);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-focus="hero"]')).toBeFocused();
    await expect
        .poll(() => rows.evaluate((element) => element.scrollTop))
        .toBe(scroll);
});
