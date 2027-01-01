import { expect, type Page } from '@playwright/test';
import { fillTvField, nav, xtream } from './helpers';

/** Exercise the real metadata client against the local fictional API and artwork. */
export async function enableMarketingTmdb(page: Page): Promise<void> {
    for (const origin of [
        'https://api.themoviedb.org/3/**',
        'https://image.tmdb.org/**',
    ]) {
        await page.route(origin, async (route) => {
            const url = new URL(route.request().url());
            url.searchParams.delete('api_key');
            // Do not forward authorization headers or follow arbitrary redirects.
            const local = (path: string) =>
                page.request.get(`${xtream}${path}`, { maxRedirects: 0 });
            let response = await local(`/tmdb${url.pathname}${url.search}`);
            if (response.status() === 302) {
                const asset = response.headers()['location'];
                if (!asset?.startsWith('/assets/marketing/'))
                    return route.abort();
                response = await local(asset);
            }
            if (response.status() >= 300 && response.status() < 400)
                return route.abort();
            await route.fulfill({ response });
        });
    }
    await nav(page, 'Settings');
    await page
        .getByRole('tab', { name: 'Metadata · TMDB', exact: false })
        .click();
    await page.getByLabel('Use TMDB metadata').check();
    await fillTvField(
        page.getByLabel('TMDB API key or read access token'),
        'synthetic-demo-key'
    );
    await page.getByRole('button', { name: 'Save TMDB settings' }).click();
    await expect(page.locator('.tmdb-settings [role=status]')).toContainText(
        'saved'
    );
}
