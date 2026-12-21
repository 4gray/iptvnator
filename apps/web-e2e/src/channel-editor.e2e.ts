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

async function seedSource(page: Page) {
    await page.route('**/__channel-editor-seed__', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
    );
    await page.goto('/__channel-editor-seed__');
    await page.evaluate((sourceId) => {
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
        ];
        return new Promise<void>((resolve, reject) => {
            const opening = indexedDB.open('iptvnator', 1);
            opening.onerror = () => reject(opening.error);
            opening.onupgradeneeded = () => {
                const store = opening.result.createObjectStore('playlists', {
                    keyPath: '_id',
                });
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
                store.add({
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
                });
            };
            opening.onsuccess = () => {
                opening.result.close();
                resolve();
            };
        });
    }, sourceId);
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

test('edits the channels of a source by keyboard, search and rule @m3u', async ({
    page,
}) => {
    await seedSource(page);
    await page.goto('/workspace/sources');
    await page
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
