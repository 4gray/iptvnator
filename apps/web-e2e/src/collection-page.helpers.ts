import { type Locator, type Page } from '@playwright/test';

/** Removes a poster's title through its ⋮ menu (Favorites, Recent, Watched). */
export async function removeCollectionCard(
    page: Page,
    card: Locator
): Promise<void> {
    await card.hover();
    await card.locator('[data-test-id="collection-item-actions"]').click();
    await page.locator('[data-test-id="collection-item-remove"]').click();
}
