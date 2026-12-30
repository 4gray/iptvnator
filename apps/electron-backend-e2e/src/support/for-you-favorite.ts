import { expect, type Page } from '@playwright/test';

/** A previous detail may stay visible while the selected movie is loading. */
export async function favoriteSelectedMovie(
    page: Page,
    title: string,
    streamId: string
): Promise<void> {
    await page.waitForURL(
        (url) => {
            const parts = url.pathname.split('/');
            return (
                parts[parts.length - 3] === 'vod' &&
                parts[parts.length - 1] === streamId
            );
        },
        { timeout: 20_000 }
    );
    const hero = page.locator('app-content-hero').filter({
        has: page.getByRole('heading', { name: title, exact: true }),
    });
    const add = hero.getByRole('button', {
        name: 'Add to favorites',
        exact: true,
    });
    const remove = hero.getByRole('button', {
        name: 'Remove from favorites',
        exact: true,
    });
    // This fixture starts with no favorites. Wait for the new title's own
    // unselected control, not the previous movie's already-selected control.
    await expect(add).toBeVisible({ timeout: 20_000 });
    // The hero re-renders when the TMDB answer lands, so a click can be lost.
    await expect(async () => {
        if (await add.isVisible()) await add.click();
        await expect(remove).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
}
