import { test, expect } from '@playwright/test';
import { nav, fillTvField } from './helpers';
import { seed, picker } from './profile-picker-fixture';

test('compact profile rail screenshot', async ({ page }, testInfo) => {
    await seed(page, true, { marketing: true });
    const dialog = await picker(page);
    await dialog.getByRole('button', { name: /Household/ }).click();
    await expect(dialog).toHaveCount(0);
    await nav(page, 'Movies');
    const poster = page.locator('.poster-card').first();
    await expect(poster).toBeVisible();
    await expect
        .poll(() =>
            poster
                .locator('img')
                .evaluate((img: HTMLImageElement) => img.naturalWidth)
        )
        .toBeGreaterThan(0);
    await page.keyboard.press('ArrowDown');
    await page.locator('[data-focus="nav:home"]').focus();
    await expect(page.locator('[data-focus="nav:home"] .nav-label')).toHaveCSS(
        'opacity',
        '1'
    );
    await page.screenshot({
        path:
            process.env['TV_RAIL_SCREENSHOT'] ||
            testInfo.outputPath('rail.png'),
    });
    await poster.focus();
    await expect(page.locator('[data-focus="nav:home"] .nav-label')).toHaveCSS(
        'opacity',
        '0'
    );
    await page.screenshot({
        path:
            process.env['TV_RAIL_COLLAPSED_SCREENSHOT'] ||
            testInfo.outputPath('rail-collapsed.png'),
    });
});

for (const viewport of [
    { width: 1920, height: 1080, rail: 64, expanded: 156 },
    { width: 800, height: 720, rail: 56, expanded: 136 },
]) {
    test(
        'compact profile rail remote and pointer at ' + viewport.width,
        async ({ page }) => {
            await page.setViewportSize({
                width: viewport.width,
                height: viewport.height,
            });
            await seed(page, true, { marketing: true });
            let dialog = await picker(page);
            await dialog.getByRole('button', { name: /Household/ }).click();
            await expect(dialog).toHaveCount(0);
            await nav(page, 'Movies');

            const rail = page.locator('aside');
            const home = page.locator('[data-focus="nav:home"]');
            const profile = page.getByRole('button', {
                name: 'Switch profile: Household',
            });
            const poster = page.locator('.poster-card').first();
            await expect(poster).toBeVisible();
            await expect(profile.locator('.nav-label')).toHaveText('Household');
            await expect(profile.locator('.nav-profile-avatar')).toHaveText(
                'H'
            );
            const profileBox = await profile.boundingBox();
            const homeBox = await home.boundingBox();
            if (!profileBox || !homeBox)
                throw new Error('Missing rail entries');
            expect(profileBox.y).toBeLessThan(homeBox.y);
            await poster.focus();
            await page.keyboard.press('ArrowLeft');
            await expect(home).toBeFocused();
            await expect(profile.locator('.nav-label')).toHaveCSS(
                'opacity',
                '1'
            );
            await expect(rail).toHaveCSS('width', viewport.rail + 'px');
            await page.keyboard.press('ArrowUp');
            await expect(profile).toBeFocused();
            await page.keyboard.press('ArrowDown');
            await expect(home).toBeFocused();
            await page.keyboard.press('ArrowUp');
            await page.keyboard.press('Enter');
            dialog = await picker(page);
            await dialog.getByRole('button', { name: /Taylor/ }).click();
            await expect(dialog).toHaveCount(0);
            const switched = page.getByRole('button', {
                name: 'Switch profile: Taylor',
            });
            await expect(switched.locator('.nav-profile-avatar')).toHaveText(
                'T'
            );

            const content = await page.locator('main').boundingBox();
            await page.mouse.move(3, 3);
            await expect(rail).toHaveCSS('width', viewport.expanded + 'px');
            await expect(switched.locator('.nav-label')).toHaveCSS(
                'opacity',
                '1'
            );
            expect(await page.locator('main').boundingBox()).toEqual(content);
            await page.mouse.move(viewport.expanded + 25, 15);
            await expect(rail).toHaveCSS('width', viewport.rail + 'px');
            await expect(switched.locator('.nav-label')).toHaveCSS(
                'opacity',
                '0'
            );
            await page.mouse.move(3, 3);
            await expect(rail).toHaveCSS('width', viewport.expanded + 'px');
            await switched.click({ position: { x: 90, y: 25 } });
            await picker(page);
        }
    );
}

for (const viewport of [
    { width: 1920, height: 1080 },
    { width: 1280, height: 720 },
]) {
    test(
        'minimal full-screen profile chooser and PIN at ' + viewport.width,
        async ({ page }, testInfo) => {
            await page.setViewportSize(viewport);
            const stats = await seed(page);
            const dialog = await picker(page);
            const cards = dialog.locator('.profile-card');
            await expect(cards).toHaveCount(4);
            await expect(cards.locator('small, .profile-lock')).toHaveCount(0);
            await expect(
                dialog.getByText(
                    'Viewing history and favorites stay separate on this TV.'
                )
            ).toHaveCount(0);
            await expect(cards.nth(0)).toBeFocused();
            const focusColor = await cards
                .first()
                .evaluate(
                    (el) =>
                        'rgb(' +
                        getComputedStyle(el)
                            .getPropertyValue('--tv-focus-rgb')
                            .trim() +
                        ')'
                );
            await expect(cards.first()).toHaveCSS(
                'background-color',
                focusColor
            );
            await expect(cards.nth(1).getByText('PIN required')).toBeVisible();
            await expect(cards.nth(3).getByText('Unavailable')).toBeVisible();
            const boxes = await Promise.all(
                [0, 1, 2, 3].map((index) => cards.nth(index).boundingBox())
            );
            if (boxes.some((box) => !box))
                throw new Error('Missing profile card bounds');
            const [first, second, third, fourth] = boxes.map((box) => box!);
            expect(
                Math.max(first.y, second.y, third.y, fourth.y) -
                    Math.min(first.y, second.y, third.y, fourth.y)
            ).toBeLessThan(2);
            expect(
                Math.abs(
                    (first.x + fourth.x + fourth.width) / 2 - viewport.width / 2
                )
            ).toBeLessThan(2);
            expect(first.x).toBeGreaterThan(0);
            expect(fourth.x + fourth.width).toBeLessThan(viewport.width);
            await expect(
                dialog.getByRole('button', { name: /Kids/ })
            ).toBeDisabled();
            await page.screenshot({
                path: testInfo.outputPath(
                    'minimal-profile-' + viewport.width + '.png'
                ),
            });
            const reads = stats.profileReads();
            await page.keyboard.press('ArrowRight');
            await expect(cards.nth(1)).toBeFocused();
            await page.keyboard.press('ArrowRight');
            await expect(cards.nth(2)).toBeFocused();
            await page.keyboard.press('ArrowLeft');
            await expect(cards.nth(1)).toBeFocused();
            expect(stats.unlockCalls()).toBe(0);
            expect(stats.profileReads()).toBe(reads);
            await page.keyboard.press('Enter');
            const pin = dialog.getByLabel('Profile PIN');
            await expect(pin).toBeFocused();
            await expect(
                dialog.getByText('Robin', { exact: true })
            ).toBeVisible();
            await expect(
                dialog.getByRole('button', { name: 'Unlock profile' })
            ).toBeDisabled();
            await page.screenshot({
                path: testInfo.outputPath(
                    'minimal-pin-' + viewport.width + '.png'
                ),
            });
            await fillTvField(pin, '12');
            await dialog
                .getByRole('button', { name: 'Choose another profile' })
                .click();
            await expect(cards.nth(0)).toBeFocused();
            await page.keyboard.press('ArrowRight');
            await page.keyboard.press('Enter');
            await expect(dialog.getByLabel('Profile PIN')).toHaveValue('');
            expect(stats.unlockCalls()).toBe(0);
            await page.keyboard.press('Escape');
            await expect(dialog).toHaveCount(0);
        }
    );
}
