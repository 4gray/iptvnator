import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Show a collection page for one source or every source. The header has no
 * scope toggle any more (the default lives in Settings), so tests set the
 * `scope` query param the way a source's own "See all" link does, through
 * the app router instead of a full reload.
 */
export async function setCollectionScope(
    page: Page,
    scope: 'all' | 'playlist'
): Promise<void> {
    await page.evaluate((value) => {
        const url = new URL(window.location.href);
        url.searchParams.set('scope', value);
        window.history.pushState({}, '', url);
        window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    }, scope);
    await expect(page).toHaveURL(new RegExp(`[?&]scope=${scope}(?:&|$)`));
}

/** Removes a poster's title through its ⋮ menu (Favorites, Recent, Watched). */
export async function removeCollectionCard(
    page: Page,
    card: Locator
): Promise<void> {
    await card.hover();
    await card.locator('[data-test-id="collection-item-actions"]').click();
    await page.locator('[data-test-id="collection-item-remove"]').click();
}
