import { expect, test, type Page, type Locator } from '@playwright/test';
import { addSource, nav, start, fillTvField } from './helpers';
import type { UserData, Media } from '@iptvnator/tv/util';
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

async function contrast(page: Page, cards: Locator, owner = '') {
    await expect(cards.nth(1)).toBeVisible();
    await page.mouse.move(20, 20);
    await cards.first().hover();
    await cards.first().focus();
    await expect(cards.first()).toBeFocused();
    await page.waitForTimeout(200);
    const sibling = cards.nth(1);
    const opacity = () =>
        sibling.evaluate(
            (el, parent) =>
                getComputedStyle(parent ? el.closest(parent)! : el).opacity,
            owner
        );
    const pointer = await opacity();
    const focusTransform = await cards
        .first()
        .evaluate((el) => getComputedStyle(el).transform);
    await page.keyboard.press('ArrowRight');
    await expect(cards.nth(1)).toBeFocused();
    await page.waitForTimeout(200);
    const remote = await cards
        .first()
        .evaluate(
            (el, parent) =>
                getComputedStyle(parent ? el.closest(parent)! : el).opacity,
            owner
        );
    expect(focusTransform).not.toBe('none');
    return [pointer, remote];
}

for (const legacy of [false, true])
    test(`content keeps all enabled artwork bright (${legacy ? 'legacy' : 'modern'})`, async ({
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
        await addSource(page, 'xtream', {
            username: 'large',
            password: 'large',
        });
        await seedSaved(page);
        const observed: Record<string, string[]> = {};
        for (const view of ['Movies', 'Series']) {
            await nav(page, view);
            observed[view] = await contrast(
                page,
                page.locator('.poster-grid .poster-card')
            );
        }
        await nav(page, 'Search');
        await fillTvField(page.getByLabel('Search this source'), 'the');
        observed.Search = await contrast(
            page,
            page.locator('.poster-grid .poster-card')
        );
        await nav(page, 'Home');
        observed.Home = await contrast(
            page,
            page
                .locator('.rail .resume-card')
                .first()
                .locator('..')
                .locator('..')
                .locator('.resume-card'),
            '.resume-entry'
        );
        await nav(page, 'History');
        observed.History = await contrast(
            page,
            page.locator('.history-list .resume-card'),
            '.resume-entry'
        );
        await page.locator('.history-list .resume-card').first().click();
        await expect(page.locator('.tv-dialog-backdrop')).toHaveCSS(
            'background-color',
            'rgba(0, 0, 0, 0.8)'
        );
        await page.keyboard.press('Escape');
        await nav(page, 'Favorites');
        observed.Favorites = await contrast(
            page,
            page.locator('.poster-grid .poster-card')
        );
        await expect(
            page.locator('[data-focus="favorites:live"]')
        ).toBeDisabled();
        await expect(page.locator('[data-focus="favorites:live"]')).toHaveCSS(
            'opacity',
            '0.4'
        );
        await nav(page, 'TV');
        const channels = page.locator('.channel');
        await expect(channels.nth(1)).toBeVisible();
        await channels.first().hover();
        await channels.first().focus();
        await expect(channels.first()).toBeFocused();
        await expect(channels.first()).toHaveCSS(
            'background-color',
            'rgb(242, 245, 250)'
        );
        await expect(channels.nth(1)).toHaveCSS('opacity', '1');
        await page.keyboard.press('ArrowDown');
        await expect(channels.nth(1)).toBeFocused();
        console.log(JSON.stringify({ legacy, observed }));
        expect(Object.values(observed).flat()).toEqual(
            Object.values(observed)
                .flat()
                .map(() => '1')
        );
    });
