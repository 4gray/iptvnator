import { setSwitch } from './e2e-helpers';
import { expect, test } from './pwa-mock.fixture';
import {
    addXtreamPortal,
    interceptPwaProviderRequests,
} from './sources-pwa.helpers';

/**
 * With TMDB on, a title's logo is drawn above its text title in the dark
 * theme. The text title always stays: the logo may be lettered in another
 * language.
 */

// Route mocks must stay authoritative across reloads of the production PWA.
test.use({
    viewport: { width: 390, height: 844 },
    colorScheme: 'dark',
    serviceWorkers: 'block',
});

const svg = (body: string, width: number, height: number) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`;

test('@mobile @xtream a phone shows the TMDB logo above the text title', async ({
    page,
    pwaMocks,
}) => {
    await interceptPwaProviderRequests(page);
    await page.route(
        (url) => url.port !== '4200' && url.hostname !== 'api.themoviedb.org',
        (route) => {
            if (route.request().resourceType() !== 'image')
                return route.fallback();
            const logo = route.request().url().includes('synthetic-logo');
            return route.fulfill({
                contentType: 'image/svg+xml',
                body: logo
                    ? svg(
                          '<text x="0" y="86" fill="white" font-family="serif" font-weight="700" font-size="96" letter-spacing="6">SUMMIT</text>',
                          500,
                          110
                      )
                    : svg(
                          '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7d9cc0"/><stop offset="1" stop-color="#18222e"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="900" cy="250" r="150" fill="#f0c98a" opacity=".8"/>',
                          1280,
                          720
                      ),
            });
        }
    );
    await page.route('https://api.themoviedb.org/**', (route) => {
        const url = new URL(route.request().url());
        const title = url.searchParams.get('query') ?? 'Synthetic Summit';
        if (url.pathname.includes('/search/'))
            return route.fulfill({
                json: {
                    results: [{ id: 900301, title, original_title: title }],
                },
            });
        return route.fulfill({
            json: {
                id: 900301,
                title: 'Synthetic Summit',
                original_language: 'en',
                overview: 'A synthetic plot for the logo test.',
                backdrop_path: '/synthetic-backdrop.svg',
                release_dates: { results: [] },
                images: {
                    logos: [
                        { file_path: '/synthetic-logo.svg', iso_639_1: 'en' },
                    ],
                },
            },
        });
    });

    await page.goto('/workspace/settings/tmdb');
    await setSwitch(
        page.locator('[data-test-id="tmdb-enabled"] [role="switch"]'),
        true
    );
    await page.locator('[data-test-id="tmdb-api-key"]').fill('fixture-key');
    const saveSettings = page.getByRole('button', { name: 'Save changes' });
    await saveSettings.click();
    await expect(saveSettings).toBeHidden();

    await page.goto('/');
    await addXtreamPortal(page, 'Synthetic Phone Logo', pwaMocks);
    const cards = page.locator('mat-card[data-catalog-focus-key]');
    await expect(cards.first()).toBeVisible();
    await cards.first().click();

    const hero = page.locator('app-portal-detail-shell section.hero');
    const logo = hero.locator('[data-test-id="detail-logo"]');
    const title = hero.locator('h1.details__title');
    await expect(logo).toBeVisible();
    await expect(logo).toHaveAttribute('src', /\/w500\/synthetic-logo\.png$/);
    await expect(title).toBeVisible();
    await expect(title).toHaveClass(/details__title--with-logo/);

    // The logo sits above the text title and inside the column.
    const logoBox = await logo.boundingBox();
    const titleBox = await title.boundingBox();
    expect(logoBox!.y + logoBox!.height).toBeLessThanOrEqual(titleBox!.y);
    expect(logoBox!.x + logoBox!.width).toBeLessThanOrEqual(390 - 16);
    if (process.env['SHOT_DIR']) {
        await page.waitForTimeout(800);
        await page.screenshot({
            path: `${process.env['SHOT_DIR']}/detail-logo-after.png`,
        });
    }
});
