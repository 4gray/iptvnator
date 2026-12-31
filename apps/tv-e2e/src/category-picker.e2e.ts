import { expect, test } from '@playwright/test';
import { backend, fillTvField, nav, start, xtream } from './helpers';
import { tvOrigins } from '../ports';

test('browse category manager reads source defaults and explicit TV edits reach server peers', async ({
    page,
    request,
}, testInfo) => {
    test.setTimeout(90000);
    const server = tvOrigins.library;
    const auth = { Authorization: 'Bearer tv-library-test' };
    expect(
        (await request.delete(server + '/v1/playlists', { headers: auth })).ok()
    ).toBeTruthy();
    expect(
        (
            await request.put(server + '/v1/playlists/category-picker-source', {
                headers: auth,
                data: {
                    _id: 'category-picker-source',
                    title: 'Synthetic categories',
                    importDate: '',
                    lastUsage: '',
                    autoRefresh: false,
                    count: 0,
                    serverUrl: xtream,
                    username: 'large',
                    password: 'large',
                },
            })
        ).ok()
    ).toBeTruthy();
    const instance = await (await request.get(server + '/v1/instance')).json();
    const headers = { ...auth, 'X-IPTVnator-Instance-Id': instance.instanceId };
    const path =
        server +
        '/v1/playlists/category-picker-source/category-selection?section=movie&scope=shared';
    const read = async () => {
        const res = await request.get(path, { headers });
        expect(res.ok()).toBeTruthy();
        return res.json();
    };
    const inventory = await (
        await request.get(
            xtream +
                '/player_api.php?username=large&password=large&action=get_vod_categories'
        )
    ).json();
    expect(inventory.length).toBeGreaterThan(1);
    const [first, second] = inventory;
    const firstId = String(first.category_id),
        secondId = String(second.category_id);
    const initial = await read();
    const seeded = await request.patch(path, {
        headers: { ...headers, 'If-Match': initial.etag },
        data: {
            sourceIncarnation: initial.address.sourceIncarnation,
            defaultEnabled: false,
            changes: [{ categoryId: firstId, enabled: true }],
        },
    });
    expect(seeded.ok()).toBeTruthy();
    const baseline = await read();
    await start(page);
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    await nav(page, 'Settings');
    await page.getByRole('tab', { name: 'Library & sync' }).click();
    await fillTvField(page.getByLabel('Library server URL'), server);
    await fillTvField(
        page.getByLabel('Library access token (if required)'),
        'tv-library-test'
    );
    await page
        .getByRole('button', { name: 'Connect library', exact: true })
        .click();
    await nav(page, 'Movies');
    const category = page.getByRole('combobox', {
        name: 'Category',
        exact: true,
    });
    await expect(category).toBeVisible();
    const open = async () => {
        await category.click();
        await page
            .getByRole('button', { name: 'Manage categories', exact: true })
            .click();
    };
    await open();
    const dialog = page.getByRole('dialog', { name: 'Manage categories' });
    const row = (id: string) =>
        dialog.locator(`[data-focus="category-selection:${id}"]`);
    await expect(row(firstId)).toHaveAttribute('aria-pressed', 'true');
    await expect(row(secondId)).toHaveAttribute('aria-pressed', 'false');
    await expect(row(firstId)).toBeEnabled();
    const search = dialog.getByLabel('Find a category');
    await search.focus();
    await page.keyboard.press('Tab');
    await expect(row(firstId)).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(search).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(row(firstId)).toBeFocused();
    const refreshed = page.waitForResponse(
        (response) =>
            response.url().includes('/category-selection?') &&
            response.request().method() === 'GET'
    );
    await page.evaluate(() =>
        document.dispatchEvent(new Event('visibilitychange'))
    );
    await refreshed;
    await expect(row(firstId)).toBeEnabled();
    await expect(row(firstId)).toBeFocused();
    await dialog.screenshot({
        path: testInfo.outputPath('category-manager.png'),
    });
    await row(firstId).click();
    await row(secondId).click();
    expect((await read()).etag).toEqual(baseline.etag);
    await dialog
        .getByRole('button', { name: 'Save selections (2)', exact: true })
        .click();
    await expect
        .poll(async () => (await read()).baseline.revision)
        .toEqual(baseline.baseline.revision + 1);
    const updated = await read();
    expect(updated.baseline.choices).toContainEqual({
        categoryId: secondId,
        enabled: true,
    });
    expect(updated.baseline.choices).not.toContainEqual({
        categoryId: firstId,
        enabled: true,
    });
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(category).toBeFocused();
    const peer = await request.patch(path, {
        headers: { ...headers, 'If-Match': updated.etag },
        data: {
            sourceIncarnation: updated.address.sourceIncarnation,
            changes: [
                { categoryId: firstId, enabled: true },
                { categoryId: secondId, enabled: false },
            ],
        },
    });
    expect(peer.ok()).toBeTruthy();
    await open();
    await expect(row(firstId)).toHaveAttribute('aria-pressed', 'true');
    await expect(row(secondId)).toHaveAttribute('aria-pressed', 'false');
});
