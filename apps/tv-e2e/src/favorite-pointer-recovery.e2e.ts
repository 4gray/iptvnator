import { expect, test, type Page } from '@playwright/test';
import { addSource, backFromPlayback, nav, start } from './helpers';
import { prepareLiveMedia } from './live-media';
import type { Media, UserData } from '@iptvnator/tv/util';

async function seedChannels(page: Page, count = 3) {
    await nav(page, 'TV');
    const ids = await page
        .locator('.channel')
        .evaluateAll((items) =>
            items.slice(0, 3).map((el) => el.getAttribute('data-focus')!)
        );
    expect(ids.length).toBe(3);
    ids.splice(count);
    await nav(page, 'Movies');
    const movieId = await page
        .locator('.poster-card')
        .first()
        .getAttribute('data-focus');
    await page.evaluate(
        async ({ ids, movieId }) => {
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
                    const saved = req.result as {
                        version: number;
                        data: UserData;
                    };
                    const source = saved.data.sources[0];
                    saved.data.favorites = ids.map((id, i): Media => ({
                        id,
                        sourceId: source.id,
                        providerId: JSON.parse(id)[3],
                        kind: 'live',
                        title: `Synthetic channel ${i + 1}`,
                        raw: {},
                    }));
                    if (movieId)
                        saved.data.favorites.push({
                            id: movieId,
                            sourceId: source.id,
                            providerId: JSON.parse(movieId)[3],
                            kind: 'movie',
                            title: 'Synthetic saved film',
                            raw: { container_extension: 'mp4' },
                        });
                    store.put(saved, 'user');
                };
                tx.oncomplete = () => resolve();
                tx.onerror = tx.onabort = () => reject(tx.error);
            });
            db.close();
        },
        { ids, movieId }
    );
    await page.reload();
    await prepareLiveMedia(page);
    await nav(page, 'Favorites');
    await page.locator('[data-focus="favorites:live"]').click();
    await expect(page.locator('.channel-card')).toHaveCount(count);
}
for (const legacy of [false, true])
    test(`favorite channels remain bright and pointer-clickable after removal (${legacy ? 'legacy' : 'modern'})`, async ({
        page,
    }) => {
        if (legacy)
            await page.addInitScript(() => {
                const query = Document.prototype.querySelector;
                Document.prototype.querySelector = function (selector: string) {
                    if (selector.includes(':focus-within'))
                        throw new DOMException(
                            'Unsupported selector',
                            'SyntaxError'
                        );
                    return query.call(this, selector);
                };
            });
        await start(page);
        await addSource(page, 'xtream');
        await seedChannels(page);
        const cards = page.locator('.channel-card');
        const first = cards.first();
        await first.hover();
        await expect(first).toBeFocused();
        // Wait for focus transition to settle so the before/after observation is exact.
        await page.waitForTimeout(200);
        const opacity = await cards
            .nth(1)
            .evaluate((el) => getComputedStyle(el).opacity);

        await first.click();
        await expect(page.locator('.native-player.fullscreen')).toBeVisible();
        const toggle = page.locator('.native-player.fullscreen .tv-toggle');
        await expect(toggle).toHaveAttribute('aria-pressed', 'true');
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-pressed', 'false');
        await backFromPlayback(page);
        await expect(cards).toHaveCount(2);
        await expect(page.locator('.native-player')).toBeHidden();
        await expect(page.locator('video[src],video source')).toHaveCount(0);
        await expect(
            page.locator('[data-focus="favorites:live"]')
        ).toBeFocused();
        await expect(page.locator('[data-tv-modal]')).toHaveCount(0);
        await expect(page.locator('main')).toBeVisible();
        const next = cards.first();
        await next.hover();
        const hits = await next.evaluate((el) => {
            const rect = el.getBoundingClientRect();
            return !!document
                .elementFromPoint(
                    rect.left + rect.width / 2,
                    rect.top + rect.height / 2
                )
                ?.closest('.channel-card');
        });
        expect(hits).toBe(true);
        await next.click();
        await expect(page.locator('.native-player.fullscreen')).toBeVisible();
        await backFromPlayback(page);
        await expect(cards).toHaveCount(2);
        console.log(
            JSON.stringify({
                legacy,
                opacity,
                hits,
                remaining: await cards.count(),
            })
        );
        expect(opacity).toBe('1');
    });

test('removing the last channel restores the type tab and keeps the other type clickable', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    await seedChannels(page, 1);
    await page.locator('.channel-card').first().click();
    await expect(page.locator('.native-player.fullscreen')).toBeVisible();
    const toggle = page.locator('.native-player.fullscreen .tv-toggle');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await backFromPlayback(page);
    await expect(page.locator('.channel-card')).toHaveCount(0);
    await expect(page.locator('[data-focus="favorites:live"]')).toBeFocused();
    await expect(page.locator('[data-tv-modal]')).toHaveCount(0);
    await expect(page.locator('.native-player')).toBeHidden();
    await expect(page.locator('video[src],video source')).toHaveCount(0);
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('[data-focus="favorites:movie"]')).toBeFocused();
    await page.locator('[data-focus="favorites:movie"]').click();
    await expect(page.locator('.poster-card')).toHaveCount(1);
    await page.locator('.poster-card').click();
    await expect(page.locator('.detail-hero')).toBeVisible();
});
