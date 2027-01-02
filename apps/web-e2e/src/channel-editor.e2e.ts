import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const sourceId = 'synthetic-editor-m3u';

test.use({ serviceWorkers: 'block' });

const byTestId = (page: Page, id: string) =>
    page.locator(`[data-test-id="${id}"]`);
const listed = (page: Page, name: string) =>
    byTestId(page, 'channel-item').filter({ hasText: name });
const row = (page: Page, name: string) =>
    byTestId(page, 'channel-editor-row').filter({
        has: page.getByText(name, { exact: true }),
    });
const total = (page: Page) => byTestId(page, 'channel-editor-total');

async function seedSource(page: Page, extraNews: string[] = []) {
    await page.route('**/__channel-editor-seed__', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
    );
    await page.goto('/__channel-editor-seed__');
    await page.evaluate(
        ({ sourceId, extraNews }) => {
            const channel = (name: string, group: string) => ({
                id: `synthetic-${name}`,
                name,
                url: `https://fixture.invalid/${encodeURIComponent(name)}.m3u8`,
                group: { title: group },
                tvg: { id: '', name: '', logo: '' },
                http: {},
            });
            const items = [
                channel('Synthetic alpha HD', 'Synthetic news'),
                channel('Synthetic alpha SD', 'Synthetic news'),
                channel('Synthetic beta', 'Synthetic news'),
                channel('Synthetic gamma SD', 'Synthetic sports'),
                channel('Synthetic delta', 'Synthetic sports'),
                ...extraNews.map((name) => channel(name, 'Synthetic news')),
            ];
            return new Promise<void>((resolve, reject) => {
                const opening = indexedDB.open('iptvnator', 1);
                opening.onerror = () => reject(opening.error);
                opening.onupgradeneeded = () => {
                    const store = opening.result.createObjectStore(
                        'playlists',
                        {
                            keyPath: '_id',
                        }
                    );
                    for (const name of [
                        '_id',
                        'filename',
                        'title',
                        'count',
                        'playlist',
                        'importDate',
                        'lastUsage',
                        'favorites',
                        'recentlyViewed',
                        'autoRefresh',
                        'url',
                        'filePath',
                    ]) {
                        store.createIndex(name, name);
                    }
                    const source = {
                        _id: sourceId,
                        title: 'Synthetic source',
                        count: items.length,
                        favorites: [],
                        recentlyViewed: [],
                        autoRefresh: false,
                        playlist: {
                            header: { attrs: {}, raw: '#EXTM3U' },
                            items,
                        },
                    };
                    store.add(source);
                    store.add({
                        ...source,
                        _id: `${sourceId}-other`,
                        title: 'Synthetic other',
                        count: 2,
                        playlist: {
                            ...source.playlist,
                            items: items.slice(3, 5),
                        },
                    });
                };
                opening.onsuccess = () => {
                    opening.result.close();
                    resolve();
                };
            });
        },
        { sourceId, extraNews }
    );
}

test('hides a channel from its menu and undoes it @m3u', async ({ page }) => {
    await seedSource(page);
    await page.goto(`/workspace/playlists/${sourceId}/all`);
    await expect(byTestId(page, 'channel-item')).toHaveCount(5);

    await listed(page, 'Synthetic beta').click({ button: 'right' });
    await page.locator('[data-testid="channel-hide"]').click();
    await expect(listed(page, 'Synthetic beta')).toHaveCount(0);

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(listed(page, 'Synthetic beta')).toHaveCount(1);
});

test('leaves a separator entry out until the source keeps them @m3u', async ({
    page,
}) => {
    const separator = '##### SYNTHETIC BLOCK #####';
    await seedSource(page, [separator]);
    await page.goto(`/workspace/playlists/${sourceId}/all`);
    await expect(byTestId(page, 'channel-item')).toHaveCount(5);
    await expect(listed(page, separator)).toHaveCount(0);

    await page.goto(`/workspace/sources/${sourceId}/channels`);
    await expect(byTestId(page, 'channel-editor-row')).toHaveCount(6);
    await expect(total(page)).toHaveText('5 of 6 visible');
    await byTestId(page, 'channel-editor-hide-separators')
        .getByRole('switch')
        .click();
    await expect(total(page)).toHaveText('6 of 6 visible');

    await byTestId(page, 'channel-editor-done').click();
    await page.goto(`/workspace/playlists/${sourceId}/all`);
    await expect(listed(page, separator)).toHaveCount(1);
});

test('edits the channels of a source by keyboard, search and rule @m3u', async ({
    page,
}) => {
    await seedSource(page);
    await page.goto('/workspace/sources');
    await page
        .locator('app-source-row')
        .filter({ hasText: 'Synthetic source' })
        .getByRole('button', { name: /more|actions/i })
        .last()
        .click();
    await byTestId(page, 'source-edit-channels').click();
    await expect(page).toHaveURL(new RegExp(`/sources/${sourceId}/channels`));
    await expect(byTestId(page, 'channel-editor-row')).toHaveCount(5);
    await expect(total(page)).toHaveText('5 of 5 visible');

    // One channel by keyboard, and back.
    await row(page, 'Synthetic beta').click();
    await page.keyboard.press('h');
    await expect(total(page)).toHaveText('4 of 5 visible');
    await byTestId(page, 'channel-editor-undo').click();
    await expect(total(page)).toHaveText('5 of 5 visible');

    // Everything a search finds, saved as a rule.
    await page.keyboard.press('Escape');
    await page.keyboard.press('/');
    await page.keyboard.type('sd');
    await expect(byTestId(page, 'channel-editor-found')).toHaveText('Found: 2');
    await byTestId(page, 'channel-editor-save-rule').click();
    await expect(byTestId(page, 'channel-editor-rule')).toContainText('sd');
    await expect(total(page)).toHaveText('3 of 5 visible');
    await byTestId(page, 'channel-editor-search').fill('');

    // Only one channel of a category.
    await row(page, 'Synthetic alpha HD').click();
    await byTestId(page, 'channel-editor-keep-only').click();
    await expect(total(page)).toHaveText('2 of 5 visible');

    // The channel list agrees, also after a reload.
    await byTestId(page, 'channel-editor-done').click();
    await expect(page).toHaveURL(/\/workspace\/sources$/);
    await page.goto(`/workspace/playlists/${sourceId}/all`);
    await expect(byTestId(page, 'channel-item')).toHaveCount(2);
    await expect(listed(page, 'Synthetic alpha HD')).toHaveCount(1);
    await expect(listed(page, 'Synthetic delta')).toHaveCount(1);
});

test('covers a range with Shift and a click @m3u', async ({ page }) => {
    await seedSource(page);
    await page.goto(`/workspace/sources/${sourceId}/channels`);
    const pick = (name: string) =>
        row(page, name).locator('[data-test-id="channel-editor-pick"]');
    await pick('Synthetic alpha HD').click();
    await pick('Synthetic gamma SD').click({ modifiers: ['Shift'] });
    await expect(
        page.locator('[role="option"][aria-selected="true"]')
    ).toHaveCount(4);

    const boxes = byTestId(page, 'channel-editor-category').locator('input');
    await boxes.first().click();
    await boxes.last().focus();
    await page.keyboard.press('Shift+Space');
    await expect(total(page)).toHaveText('0 of 0 visible');
    await byTestId(page, 'channel-editor-undo').click();
    await expect(total(page)).toHaveText('2 of 2 visible');
});

test('folds categories of the list and acts on one @m3u', async ({ page }) => {
    await seedSource(page);
    await page.goto(`/workspace/sources/${sourceId}/channels`);
    await byTestId(page, 'channel-editor-layout-list').click();
    const pinned = byTestId(page, 'channel-editor-list-pinned');
    await expect(pinned).toContainText('Synthetic news');

    await pinned.locator('[data-test-id="channel-editor-fold"]').click();
    await expect(byTestId(page, 'channel-editor-row')).toHaveCount(2);
    await pinned.locator('[data-test-id="channel-editor-column-menu"]').click();
    await page.getByRole('menuitem', { name: 'Hide all channels' }).click();
    await expect(pinned).toContainText('0 of 3 visible');

    await byTestId(page, 'channel-editor-fold-all').click();
    await expect(byTestId(page, 'channel-editor-row')).toHaveCount(0);
    await byTestId(page, 'channel-editor-fold-all').click();
    await expect(byTestId(page, 'channel-editor-row')).toHaveCount(5);
});

test('switches the edited source in the header @m3u', async ({ page }) => {
    await seedSource(page);
    await page.goto('/workspace/sources');
    await byTestId(page, 'sources-edit-channels').click();
    await expect(total(page)).toContainText('5 of 5');

    await page.locator('app-playlist-switcher button').first().click();
    await page
        .locator('app-playlist-switcher-panel app-source-row')
        .filter({ hasText: 'Synthetic other' })
        .first()
        .click();
    await expect(total(page)).toContainText('2 of 2');

    // One step leaves the editor, whatever was switched in it.
    await byTestId(page, 'channel-editor-done').click();
    await expect(page).toHaveURL(/\/workspace\/sources$/);
});

test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('opens as the list, every row inside the screen @m3u @mobile', async ({
        page,
    }, testInfo) => {
        await seedSource(page);
        await page.goto(`/workspace/sources/${sourceId}/channels`);

        // The board would show one column and the edge of the next.
        await expect(byTestId(page, 'channel-editor-list')).toBeVisible();
        await expect(
            byTestId(page, 'channel-editor-list-pinned')
        ).toContainText('Synthetic news');
        await expect(byTestId(page, 'channel-editor-row')).toHaveCount(5);
        const row = await byTestId(page, 'channel-editor-row')
            .first()
            .boundingBox();
        expect(row!.x).toBeGreaterThanOrEqual(0);
        expect(row!.x + row!.width).toBeLessThanOrEqual(390);
        await page.screenshot({ path: testInfo.outputPath('editor.png') });

        // One row of tools: the search, the filter and a menu.
        const search = await byTestId(
            page,
            'channel-editor-search'
        ).boundingBox();
        const more = await byTestId(
            page,
            'channel-editor-more-menu'
        ).boundingBox();
        expect(Math.abs(search!.y - more!.y)).toBeLessThan(search!.height);
        expect(more!.x + more!.width).toBeLessThanOrEqual(390);
        await byTestId(page, 'channel-editor-filter-menu').click();
        await byTestId(page, 'channel-editor-filter-visible').click();
        await expect(
            byTestId(page, 'channel-editor-filter-menu')
        ).toContainText('Visible');

        // The board is still two taps away, by name.
        await byTestId(page, 'channel-editor-more-menu').click();
        await expect(
            page.getByRole('menuitemradio', { name: 'Columns' })
        ).toBeVisible();
        await byTestId(page, 'channel-editor-layout-board').click();
        await expect(byTestId(page, 'channel-editor-list')).toHaveCount(0);
    });
});
