import { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

/** Index of the dot marked `aria-current`, i.e. the slide on screen. */
async function activeDotIndex(page: Page): Promise<number> {
    return page
        .getByTestId('dashboard-hero-dot')
        .evaluateAll((dots) =>
            dots.findIndex((dot) => dot.getAttribute('aria-current') === 'true')
        );
}

test.describe('Dashboard hero rotation', () => {
    test('shows the Recently added poster and reuses the detail backdrop without TMDB', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await addXtreamPortal(page, {
                username: 'marketing',
                password: 'marketing',
            });
            await waitForXtreamWorkspaceReady(page);
            await goToDashboard(page);
            const hero = page.getByTestId('dashboard-hero');
            const slide = page.getByTestId('dashboard-hero-slide');
            const active = hero.locator('.hero__backdrop--active');
            const last = page.getByTestId('dashboard-hero-dot').last();
            await last.click();
            await expect(last).toHaveAttribute('aria-current', 'true');
            await expect(slide).toHaveAttribute('data-hero-kind', 'added');
            const title = await slide.locator('h2').innerText();
            const poster = active.locator('.hero__backdrop-keyart');
            await expect(poster).toHaveAttribute('src', /\/poster\//);
            await poster.evaluate((img: HTMLImageElement) => img.decode());

            await page.getByTestId('dashboard-hero-primary-action').click();
            const detail = page.locator(
                'app-content-hero .hero__backdrop-image'
            );
            await expect(detail).toHaveAttribute('src', /\/backdrop\//);
            const backdrop = await detail.evaluate(
                (image: HTMLImageElement) => image.src
            );
            await goToDashboard(page);
            await last.click();
            await expect(last).toHaveAttribute('aria-current', 'true');
            await expect(slide.locator('h2')).toHaveText(title);
            const image = active.locator('.hero__backdrop-image');
            await expect(image).toHaveAttribute('src', backdrop);
            await image.evaluate((img: HTMLImageElement) => img.decode());
            await expect(poster).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('recovers a missing Recently added poster from the provider without opening details', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.route('**/assets/marketing/poster/**', (route) =>
                route.fulfill({ status: 404 })
            );
            await addXtreamPortal(page, {
                username: 'marketing',
                password: 'marketing',
            });
            await waitForXtreamWorkspaceReady(page);
            await goToDashboard(page);
            const hero = page.getByTestId('dashboard-hero');
            await hero.hover();
            const image = hero.locator(
                '.hero__backdrop--active .hero__backdrop-image'
            );
            await expect(image).toHaveAttribute('src', /\/backdrop\//);
            await image.evaluate((img: HTMLImageElement) => img.decode());
        } finally {
            await closeElectronApp(app);
        }
    });

    // The unit tests dispatch `animationend` by hand. This drives the real
    // CSS fill animation, whose `animationend` comes from the fill's
    // `::before` and must still reach the span's handler.
    test('advances when the dot fill animation ends and holds while paused', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;

        try {
            // Xtream "recently added" titles alone give the hero several slides.
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await goToDashboard(page);

            const hero = page.getByTestId('dashboard-hero');
            await expect(hero).toBeVisible();
            await expect
                .poll(() => page.getByTestId('dashboard-hero-dot').count())
                .toBeGreaterThanOrEqual(2);
            // Keep the pointer off the hero: hovering it pauses the rotation.
            await page.mouse.move(1, 1);
            // A short interval so the test does not wait out 8 s per slide.
            await hero.evaluate((element) =>
                (element as HTMLElement).style.setProperty(
                    '--hero-rotation-ms',
                    '600ms'
                )
            );

            const first = await activeDotIndex(page);
            expect(first).toBeGreaterThanOrEqual(0);
            await expect
                .poll(() => activeDotIndex(page), { timeout: 10_000 })
                .not.toBe(first);

            const pause = page.getByTestId('dashboard-hero-pause');
            await pause.click();
            await expect(pause).toHaveAttribute('aria-pressed', 'true');
            await page.mouse.move(1, 1);
            const paused = await activeDotIndex(page);
            // Several intervals: a running fill would have advanced by now.
            await page.waitForTimeout(2_000);
            expect(await activeDotIndex(page)).toBe(paused);

            await pause.click();
            await expect(pause).toHaveAttribute('aria-pressed', 'false');
            await page.mouse.move(1, 1);
            await expect
                .poll(() => activeDotIndex(page), { timeout: 10_000 })
                .not.toBe(paused);
        } finally {
            await closeElectronApp(app);
        }
    });
});
