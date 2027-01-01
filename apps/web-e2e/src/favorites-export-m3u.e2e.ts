import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const m3uId = 'synthetic-export-m3u';
const portalId = 'synthetic-export-portal';
const stalkerId = 'synthetic-export-stalker';
const stream = 'https://fixture.invalid/export';

test.use({ serviceWorkers: 'block' });

const list = (page: Page) => page.locator('app-global-favorites-list').first();
const channel = (page: Page, name: string) =>
    list(page)
        .locator('[data-test-id="channel-item"]')
        .filter({ has: page.getByText(name, { exact: true }) });
const folder = (page: Page, name: string) =>
    page
        .locator('app-workspace-favorite-folders-panel')
        .getByRole('button', { name: new RegExp('^' + name + ' ') });

async function seedFavorites(page: Page) {
    await page.route('**/__favorites-export-seed__', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
    );
    await page.goto('/__favorites-export-seed__');
    await page.evaluate(
        ({ m3uId, portalId, stalkerId, stream }) => {
            localStorage.setItem(
                'xtream-favorites',
                JSON.stringify({ [portalId]: ['live:19'] })
            );
            localStorage.setItem(
                'xtream-collection-items',
                JSON.stringify({
                    [portalId]: {
                        'live:19': {
                            type: 'live',
                            id: 19,
                            xtream_id: 19,
                            title: 'Synthetic portal news',
                            catalog_status: 'present',
                            position: 0,
                        },
                    },
                })
            );
            return new Promise<void>((resolve, reject) => {
                const opening = indexedDB.open('iptvnator', 1);
                opening.onerror = () => reject(opening.error);
                opening.onupgradeneeded = () => {
                    const store = opening.result.createObjectStore(
                        'playlists',
                        { keyPath: '_id' }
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
                    const alpha = {
                        id: 'synthetic-alpha',
                        name: 'Synthetic alpha',
                        url: `${stream}/alpha.m3u8`,
                        group: { title: 'Synthetic group' },
                        tvg: { id: 'alpha.synthetic' },
                        http: { 'user-agent': 'SyntheticAgent/1.0' },
                    };
                    const beta = {
                        ...alpha,
                        id: 'synthetic-beta',
                        name: 'Synthetic beta',
                        url: `${stream}/beta.m3u8`,
                        tvg: { id: 'beta.synthetic' },
                        http: {},
                    };
                    store.add({
                        _id: m3uId,
                        title: 'Synthetic M3U source',
                        count: 2,
                        favorites: [alpha.id, beta.id],
                        playlist: {
                            header: { attrs: {}, raw: '#EXTM3U' },
                            items: [alpha, beta],
                        },
                        autoRefresh: false,
                        recentlyViewed: [],
                    });
                    store.add({
                        _id: portalId,
                        title: 'Synthetic portal',
                        serverUrl: 'https://fixture.invalid',
                        username: 'synthetic',
                        password: 'synthetic',
                    });
                    store.add({
                        _id: stalkerId,
                        title: 'Synthetic Stalker source',
                        portalUrl: 'https://portal.fixture.invalid/portal.php',
                        macAddress: '02:00:00:00:00:42',
                        favorites: [
                            {
                                id: '42',
                                favoriteContentType: 'itv',
                                title: 'Synthetic station',
                                cmd: `${stream}/station.ts`,
                            },
                        ],
                    });
                };
                opening.onsuccess = () => {
                    opening.result.close();
                    resolve();
                };
            });
        },
        { m3uId, portalId, stalkerId, stream }
    );
    await page.goto('/workspace/global-favorites');
}

async function exportFile(page: Page) {
    await page.locator('[data-test-id="collection-more-actions"]').click();
    const item = page.locator('[data-test-id="favorites-export-m3u"]');
    await expect(item).toHaveText(/Export as M3U playlist/);
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        item.click(),
    ]);
    const path = await download.path();
    return {
        name: download.suggestedFilename(),
        text: await readFile(path, 'utf8'),
    };
}

test('@m3u @xtream @stalker @collections exports live favorites as an M3U playlist', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await seedFavorites(page);
    await expect(channel(page, 'Synthetic station')).toBeVisible();

    const all = await exportFile(page);
    expect(all.name).toBe('Favorites.m3u');
    expect(all.text).toContain('#EXTM3U\n');
    expect(all.text).toContain(
        '#EXTINF:-1 tvg-id="alpha.synthetic" group-title="Synthetic group",Synthetic alpha\n' +
            '#EXTVLCOPT:http-user-agent=SyntheticAgent/1.0\n' +
            `${stream}/alpha.m3u8\n`
    );
    expect(all.text).toContain(`${stream}/beta.m3u8\n`);
    expect(all.text).toMatch(
        /group-title="Synthetic portal",Synthetic portal news\nhttps:\/\/fixture\.invalid\/live\/synthetic\/synthetic\/19\.(m3u8|ts)\n/
    );
    expect(all.text).not.toContain('station');
    await expect(
        page.getByText('Channels exported: 3. Left out: 1', { exact: false })
    ).toBeVisible();

    await page.locator('[data-test-id="favorite-first-folder"]').click();
    const field = page
        .getByRole('dialog')
        .getByRole('textbox', { name: 'Folder name' });
    await field.fill('Synthetic sports');
    await field.press('Enter');
    await expect(folder(page, 'Synthetic sports')).toBeVisible();
    await channel(page, 'Synthetic beta')
        .getByRole('button', { name: 'More actions' })
        .press('Enter');
    await page
        .getByRole('menuitem', { name: /^Move to folder/ })
        .press('Enter');
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('combobox', { name: 'Destination folder' }).click();
    await page
        .getByRole('option', { name: 'Synthetic sports', exact: true })
        .click();
    await expect(
        page.getByRole('listbox', { includeHidden: true })
    ).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Move', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await folder(page, 'Synthetic sports').click();
    await expect(channel(page, 'Synthetic beta')).toBeVisible();
    await expect(channel(page, 'Synthetic alpha')).toHaveCount(0);

    const filed = await exportFile(page);
    expect(filed.name).toBe('Synthetic sports.m3u');
    expect(filed.text).toBe(
        '#EXTM3U\n' +
            '#EXTINF:-1 tvg-id="beta.synthetic" group-title="Synthetic sports",Synthetic beta\n' +
            `${stream}/beta.m3u8\n`
    );
});
