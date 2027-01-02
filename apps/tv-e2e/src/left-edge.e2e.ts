import { expect, test, type Page, type Locator } from '@playwright/test';
import { addSource, nav, start, fillTvField } from './helpers';
import type { UserData, Media } from '@iptvnator/tv/util';

async function left(page: Page, legacy: boolean) {
    if (!legacy) return page.keyboard.press('ArrowLeft');
    await page.evaluate(() =>
        document.activeElement!.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Unidentified',
                keyCode: 37,
                bubbles: true,
                cancelable: true,
            })
        )
    );
}

async function exitLeft(page: Page, item: Locator, legacy: boolean) {
    await item.focus();
    await left(page, legacy);
    await expect(page.locator('[data-focus="nav:home"]')).toBeFocused();
}

async function seedSaved(page: Page) {
    await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const req = indexedDB.open('iptvnator-tv-user-data', 1);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction('state', 'readwrite');
            const store = tx.objectStore('state');
            const req = store.get('user');
            req.onsuccess = () => {
                const saved = req.result as { version: number; data: UserData };
                const source = saved.data.sources[0];
                const items: Media[] = Array.from({ length: 8 }, (_, i) => ({
                    id: JSON.stringify([
                        source.id,
                        'xtream',
                        'movie',
                        String(i + 101),
                    ]),
                    title: `Synthetic film ${i}`,
                    sourceId: source.id,
                    providerId: String(i + 101),
                    kind: 'movie',
                    raw: { stream_id: i + 101, container_extension: 'mp4' },
                }));
                saved.data.favorites = items;
                saved.data.history = items.map((item, i) => ({
                    item,
                    seconds: 60,
                    duration: 600,
                    updated: Date.now() - i * 1000,
                }));
                saved.data.positions = Object.fromEntries(
                    saved.data.history.map((p) => [p.item.id, p])
                );
                store.put(saved, 'user');
            };
            tx.oncomplete = () => resolve();
            tx.onerror = tx.onabort = () => reject(tx.error);
        });
        db.close();
    });
    await page.reload();
}

for (const legacy of [false, true])
    test(`left edge reaches Home without wrapping (${legacy ? 'legacy keyCode' : 'ArrowLeft'})`, async ({
        page,
    }) => {
        await start(page);
        await addSource(page, 'xtream', {
            username: 'large',
            password: 'large',
        });
        for (const view of ['Movies', 'Series']) {
            await nav(page, view);
            const cards = page.locator('.poster-grid [data-virtual-index]');
            await expect(cards.first()).toBeVisible();
            await cards.nth(1).focus();
            await left(page, legacy);
            await expect(cards.first()).toBeFocused();
            await left(page, legacy);
            await expect(page.locator('[data-focus="nav:home"]')).toBeFocused();
            await exitLeft(page, cards.nth(7), legacy);
        }
        await nav(page, 'Search');
        const input = page.getByLabel('Search this source');
        await fillTvField(input, 'the');
        await expect(
            page.locator('.poster-grid .poster-card').first()
        ).toBeVisible();
        await input.focus();
        await input.evaluate((el: HTMLInputElement) =>
            el.setSelectionRange(2, 2)
        );
        await left(page, legacy);
        await expect(input).toBeFocused();
        await exitLeft(
            page,
            page.locator('.poster-grid .poster-card').first(),
            legacy
        );

        await seedSaved(page);
        await nav(page, 'Home');
        const home = page.locator('[data-tv-horizontal] button').first();
        await expect(home).toBeVisible();
        await exitLeft(page, home, legacy);
        await nav(page, 'Favorites');
        await exitLeft(page, page.locator('.poster-card').first(), legacy);
        await nav(page, 'History');
        const history = page.locator('.resume-entry button').first();
        await exitLeft(page, history, legacy);
        await history.click();
        const dialog = page.locator('[data-tv-modal]').last();
        await expect(dialog).toBeVisible();
        await dialog.locator('button').first().focus();
        await left(page, legacy);
        expect(
            await dialog.evaluate((el) => el.contains(document.activeElement))
        ).toBe(true);
        await page.keyboard.press('Escape');
        await nav(page, 'TV');
        const category = page.locator('.live-category').first();
        await expect(category).toBeVisible();
        await exitLeft(page, category, legacy);
        const channel = page.locator('.channel').first();
        await channel.focus();
        await left(page, legacy);
        await expect(page.locator('.live-category:focus')).toHaveCount(1);
        await left(page, legacy);
        await expect(page.locator('[data-focus="nav:home"]')).toBeFocused();
    });
