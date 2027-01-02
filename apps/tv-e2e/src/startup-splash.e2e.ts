import { expect, test } from '@playwright/test';
import { picker, seed, server } from './profile-picker-fixture';

test('the first remote move works as soon as the profile list is ready, even mid-animation', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await seed(page);
    await picker(page);

    // Keep the library response pending so the loading state is observable
    // independently of the speed of the browser and the mock server.
    let release!: () => void;
    const pending = new Promise<void>((resolve) => (release = resolve));
    const url = server + '/v1/profiles';
    await page.route(url, async (route) => {
        await pending;
        await route.fallback();
    });
    const discovery = page.waitForRequest(url);
    await page.reload();
    await discovery;
    const splash = page.locator('#tv-boot-splash');
    try {
        await expect(splash).toBeVisible();
        await splash.locator('.tv-startup-wordmark').evaluate((wordmark) => {
            const [intro] = wordmark.getAnimations();
            intro.pause();
            intro.currentTime = 1000;
        });
    } finally {
        release();
    }

    const dialog = page.getByRole('dialog', { name: "Who's watching?" });
    await expect(
        dialog.getByRole('button', { name: /Household/ })
    ).toBeFocused();
    // An auto-retrying assertion here could hide a wait for the intro timer.
    expect(await splash.count()).toBe(0);
    await page.keyboard.press('ArrowRight');
    await expect(dialog.getByRole('button', { name: /Robin/ })).toBeFocused();
});
