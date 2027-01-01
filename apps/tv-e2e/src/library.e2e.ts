import { tvOrigins } from '../ports';
import {
    test,
    expect,
    type Page,
    type APIRequestContext,
} from '@playwright/test';
import {
    backFromPlayback,
    fillTvField,
    chooseTv,
    addSource,
    backend,
    nav,
    stalker,
    start,
    xtream,
} from './helpers';
import type { UserData } from '@iptvnator/tv/util';
const server = tvOrigins.library;
const headers = { Authorization: 'Bearer tv-library-test' };
const libraryDocument = (id: string, fields: Record<string, unknown> = {}) => ({
    _id: id,
    title: `Shared ${id}`,
    importDate: '',
    lastUsage: '',
    autoRefresh: false,
    count: 0,
    ...fields,
});
async function put(
    request: APIRequestContext,
    id: string,
    fields: Record<string, unknown>
) {
    const response = await request.put(`${server}/v1/playlists/${id}`, {
        headers,
        data: libraryDocument(id, fields),
    });
    expect(response.ok()).toBeTruthy();
}
async function connect(page: Page) {
    await nav(page, 'Settings');
    await page
        .getByRole('tab', { name: 'Library & sync', exact: false })
        .click();
    const pane = page.getByRole('region', { name: 'Server library' });
    await fillTvField(pane.getByLabel('Library server URL'), server);
    await fillTvField(
        pane.getByLabel('Library access token (if required)'),
        'tv-library-test'
    );
    await pane
        .getByRole('button', { name: 'Connect library', exact: true })
        .click();
    await expect(pane.getByRole('status')).toContainText('Connected');
    return pane;
}
async function snapshot(page: Page) {
    return page.evaluate(
        async () =>
            new Promise<UserData>((resolve) => {
                const req = indexedDB.open('iptvnator-tv-user-data');
                req.onsuccess = () => {
                    const db = req.result;
                    const tx = db.transaction('state');
                    const item = tx.objectStore('state').get('user');
                    tx.oncomplete = () => {
                        resolve(item.result?.data);
                        db.close();
                    };
                };
            })
    );
}
test.beforeEach(async ({ request }) => {
    expect(
        (await request.delete(`${server}/v1/playlists`, { headers })).ok()
    ).toBeTruthy();
});
test('source replacement leaves stale details and keeps new playback under the replacement identity', async ({
    page,
    request,
}) => {
    for (const id of ['a', 'b'])
        await put(request, id, {
            serverUrl: xtream,
            username: 'user1',
            password: 'pass1',
        });
    await start(page);
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    await connect(page);
    await nav(page, 'Sources');
    await page
        .locator('.source-row')
        .filter({ hasText: 'Shared a' })
        .getByRole('button')
        .first()
        .click();
    const original = (await snapshot(page)).activeId;
    await nav(page, 'Movies');
    await page.locator('.poster-grid .poster-card').first().click();
    await expect(page.locator('.detail-hero')).toBeVisible();
    expect(
        (await request.delete(`${server}/v1/playlists/a`, { headers })).ok()
    ).toBeTruthy();
    await page.evaluate(() =>
        document.dispatchEvent(new Event('visibilitychange'))
    );
    await expect
        .poll(async () => (await snapshot(page)).activeId)
        .not.toBe(original);
    await expect(page.locator('.detail-hero')).toHaveCount(0);
    await expect(page.locator('[data-focus="nav:home"]')).toHaveAttribute(
        'aria-current',
        'page'
    );
    const replacement = (await snapshot(page)).activeId;
    await nav(page, 'Movies');
    const card = page.locator('.poster-grid .poster-card').first();
    const key = await card.getAttribute('data-focus');
    await card.click();
    await page.getByRole('button', { name: 'Watch now' }).click();
    await expect
        .poll(async () => (await snapshot(page)).history[0]?.item.sourceId)
        .toBe(replacement);
    await backFromPlayback(page);
    await expect(page.locator('[data-focus="detail-play"]')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(
        page.locator('.poster-grid .poster-card').first()
    ).toHaveAttribute('data-focus', key!);
    await expect(
        page.locator('.poster-grid .poster-card').first()
    ).toBeFocused();
});
test('library removal of the active source resets Live categories for the replacement provider', async ({
    page,
    request,
}) => {
    await put(request, 'xtream', {
        serverUrl: xtream,
        username: 'user1',
        password: 'pass1',
    });
    await put(request, 'stalker', {
        portalUrl: `${stalker}/server/load.php`,
        macAddress: '00:1a:79:00:00:03',
    });
    await start(page);
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    await connect(page);
    await nav(page, 'Sources');
    await page
        .locator('.source-row')
        .filter({ hasText: 'Shared xtream' })
        .getByRole('button')
        .first()
        .click();
    const original = (await snapshot(page)).activeId;
    await nav(page, 'TV', false);
    await page.locator('.live-category').nth(1).click();
    await expect(
        page.locator('.channel-pane .channel-pane-header')
    ).toBeVisible();
    expect(
        (
            await request.delete(`${server}/v1/playlists/xtream`, { headers })
        ).ok()
    ).toBeTruthy();
    await page.evaluate(() =>
        document.dispatchEvent(new Event('visibilitychange'))
    );
    await expect
        .poll(async () => (await snapshot(page)).activeId)
        .not.toBe(original);
    await expect(page.locator('[data-focus="live-category:"]')).toBeVisible();
    await expect(page.locator('[data-focus="live-category:"]')).toBeFocused();
    await page.locator('[data-focus="live-category:"]').click();
    await expect(page.locator('.channel').first()).toBeVisible();
    await expect(
        page.locator('.channel-pane .channel-pane-header')
    ).toContainText('All channels');
});
test('renaming a retained server source preserves MAG identity; an explicit MAC edit normalizes it', async ({
    page,
    request,
}) => {
    const original = '00:1a:79:19:44:03';
    const identity = {
        serialNumber: ' serial ',
        deviceId1: ' device-1 ',
        deviceId2: ' device-2 ',
        signature1: ' signature-1 ',
        signature2: ' signature-2 ',
    };
    await put(request, 'mac-edit', {
        stalkerSerialNumber: identity.serialNumber,
        stalkerDeviceId1: identity.deviceId1,
        stalkerDeviceId2: identity.deviceId2,
        stalkerSignature1: identity.signature1,
        stalkerSignature2: identity.signature2,
        portalUrl: `${stalker}/server/load.php`,
        macAddress: original,
    });
    await start(page);
    await addSource(page, 'xtream');
    const pane = await connect(page);
    await pane.getByRole('button', { name: 'Disconnect library' }).click();
    await expect(pane.getByRole('status')).toContainText('Disconnected');
    await nav(page, 'Sources');
    await page
        .locator('.source-row')
        .filter({ hasText: 'Shared mac-edit' })
        .getByRole('button', { name: 'Edit', exact: true })
        .click();
    await page.getByLabel('MAC address').focus();
    await page.keyboard.press('Tab');
    await fillTvField(
        page.getByLabel('Name', { exact: true }),
        'Renamed portal'
    );
    await page.getByRole('button', { name: 'Save and connect' }).click();
    await expect
        .poll(
            async () =>
                (await snapshot(page)).sources.find(
                    (s) => s.name === 'Renamed portal'
                )?.macAddress
        )
        .toBe(original);
    expect(
        (await snapshot(page)).sources.find((s) => s.name === 'Renamed portal')
    ).toMatchObject(identity);
    await page.reload();
    await nav(page, 'Sources');
    await page
        .locator('.source-row')
        .filter({ hasText: 'Renamed portal' })
        .getByRole('button', { name: 'Edit', exact: true })
        .click();
    expect(
        (await snapshot(page)).sources.find((s) => s.name === 'Renamed portal')
    ).toMatchObject(identity);
    await fillTvField(page.getByLabel('MAC address'), '00-1a-79-19-44-04');
    await page.getByRole('button', { name: 'Save and connect' }).click();
    await expect
        .poll(
            async () =>
                (await snapshot(page)).sources.find(
                    (s) => s.name === 'Renamed portal'
                )?.macAddress
        )
        .toBe('00:1A:79:19:44:04');
});
test('shared Xtream, Stalker and M3U sources load, retain local identity and survive relaunch', async ({
    page,
    request,
}) => {
    await put(request, 'xtream', {
        serverUrl: xtream,
        username: 'user1',
        password: 'pass1',
    });
    await put(request, 'stalker', {
        portalUrl: `${stalker}/server/load.php`,
        macAddress: '00:1a:79:00:00:03',
    });
    await put(request, 'm3u', { url: `${xtream}/playlist.m3u` });
    await put(request, 'file', {
        playlist: {
            items: [
                {
                    name: 'Stored TV channel',
                    url: `${xtream}/stored-live.ts`,
                },
            ],
        },
    });
    await start(page);
    await addSource(page, 'xtream');
    const original = (await snapshot(page)).activeId;
    await connect(page);
    expect((await snapshot(page)).activeId).toBe(original);
    expect((await snapshot(page)).sources).toHaveLength(4);
    for (const name of [
        'Shared xtream',
        'Shared stalker',
        'Shared m3u',
        'Shared file',
    ]) {
        await nav(page, 'Sources');
        await page
            .locator('.source-row')
            .getByRole('button', { name: new RegExp(name) })
            .click();
        await expect(page.locator('.loading')).toBeHidden({ timeout: 25000 });
        await nav(page, 'TV');
        await expect(page.locator('.channel').first()).toBeVisible();
    }
    await page.reload();
    await expect(page.getByRole('navigation')).toBeVisible();
    expect((await snapshot(page)).sources).toHaveLength(4);
    await put(request, 'xtream', {
        title: 'Renamed on server',
        serverUrl: xtream,
        username: 'user1',
        password: 'pass1',
    });
    await nav(page, 'Settings');
    await page
        .getByRole('tab', { name: 'Library & sync', exact: false })
        .click();
    await page.getByRole('button', { name: 'Refresh library now' }).click();
    await expect
        .poll(async () =>
            (await snapshot(page)).sources.some(
                (s) => s.name === 'Renamed on server'
            )
        )
        .toBeTruthy();
    expect(
        (await snapshot(page)).sources.find(
            (s) => s.name === 'Renamed on server'
        )?.id
    ).toBe(original);
});
test('auth/offline/replaced instance preserve cache; disconnect restores original local source', async ({
    page,
    request,
}) => {
    await put(request, 'xtream', {
        serverUrl: xtream,
        username: 'user1',
        password: 'pass1',
    });
    await start(page);
    await addSource(page, 'xtream');
    const pane = await connect(page);
    await page.route(`${server}/v1/playlists**`, (route) => route.abort());
    await pane.getByRole('button', { name: 'Refresh library now' }).click();
    await expect(pane.getByRole('alert')).toContainText('unavailable');
    expect((await snapshot(page)).sources[0].name).toBe('Shared xtream');
    await page.unroute(`${server}/v1/playlists**`);
    let protectedRequests = 0;
    await page.route(`${server}/v1/**`, async (route) => {
        if (route.request().headers()['authorization']) protectedRequests++;
        if (route.request().url().endsWith('/instance'))
            await route.fulfill({
                json: {
                    service: 'iptvnator',
                    apiVersion: 1,
                    storage: 'server',
                    auth: 'token',
                    instanceId: 'replacement',
                },
            });
        else await route.continue();
    });
    await pane.getByRole('button', { name: 'Refresh library now' }).click();
    await expect(pane.getByRole('alert')).toContainText('has changed');
    expect(protectedRequests).toBe(0);
    await page.unroute(`${server}/v1/**`);
    await pane.getByRole('button', { name: 'Disconnect library' }).click();
    await expect(pane.getByRole('status')).toContainText('Disconnected');
    expect((await snapshot(page)).sources[0].name).toBe('TV xtream');
    await fillTvField(pane.getByLabel('Library server URL'), server);
    await fillTvField(
        pane.getByLabel('Library access token (if required)'),
        'wrong'
    );
    await pane
        .getByRole('button', { name: 'Connect library', exact: true })
        .click();
    await expect(pane.getByRole('alert')).toContainText('access denied');
    expect((await snapshot(page)).library).toBeUndefined();
});
test('explicit source upload uses real server storage, is idempotent and preserves unrelated server data', async ({
    page,
    request,
}) => {
    await start(page);
    await addSource(page, 'm3u');
    const before = await snapshot(page);
    const pane = await connect(page);
    await chooseTv(page, 'Local source to copy to server', before.activeId);
    await pane.getByRole('button', { name: 'Copy source to server' }).click();
    await expect(pane.getByRole('status')).toContainText('1 server sources');
    const response = await request.get(`${server}/v1/playlists`, { headers });
    const list = await response.json();
    expect(list).toHaveLength(1);
    expect(list[0]._id).toBe(before.activeId);
    expect(list[0].url).toBe(`${xtream}/playlist.m3u`);
    await pane.getByRole('button', { name: 'Refresh library now' }).click();
    await expect(pane.getByRole('status')).toContainText('Connected');
    expect((await snapshot(page)).sources).toHaveLength(1);
    await request.delete(
        `${server}/v1/playlists/${encodeURIComponent(before.activeId)}`,
        { headers }
    );
    await pane.getByRole('button', { name: 'Refresh library now' }).click();
    await expect(pane.getByRole('status')).toContainText('0 server sources');
    expect((await snapshot(page)).sources[0].id).toBe(before.activeId);
});

test('a library reply cannot interrupt playback or reconnect after disconnect', async ({
    page,
    request,
}) => {
    await put(request, 'xtream', {
        serverUrl: xtream,
        username: 'user1',
        password: 'pass1',
    });
    await start(page);
    await addSource(page, 'xtream');
    await connect(page);
    let release!: () => void;
    let started!: () => void;
    const pending = new Promise<void>((resolve) => {
        started = resolve;
    });
    const held = new Promise<void>((resolve) => {
        release = resolve;
    });
    await page.route(`${server}/v1/playlists?view=meta`, async (route) => {
        started();
        await held;
        await route
            .fulfill({
                json: [
                    libraryDocument('xtream', {
                        title: 'Late replacement',
                        serverUrl: 'http://example.invalid',
                        username: 'user1',
                        password: 'changed',
                    }),
                ],
            })
            .catch(() => undefined);
    });
    await page.getByRole('button', { name: 'Refresh library now' }).click();
    await pending;
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await page.getByRole('button', { name: 'Watch now' }).click();
    await expect
        .poll(() =>
            page
                .locator('video')
                .evaluate(
                    (v: HTMLVideoElement) => !v.paused && v.currentTime > 0
                )
        )
        .toBeTruthy();
    const response = page.waitForResponse(`${server}/v1/playlists?view=meta`);
    release();
    await (await response).finished();
    await page.evaluate(
        () =>
            new Promise<void>((resolve) =>
                requestAnimationFrame(() =>
                    requestAnimationFrame(() => resolve())
                )
            )
    );
    await expect
        .poll(async () => (await snapshot(page)).sources[0].name)
        .toBe('Shared xtream');
    await backFromPlayback(page);
    await nav(page, 'Settings');
    await page
        .getByRole('tab', { name: 'Library & sync', exact: false })
        .click();
    await expect(
        page.getByRole('region', { name: 'Server library' }).getByRole('alert')
    ).toContainText('deferred');
    let releaseAgain!: () => void;
    let startedAgain!: () => void;
    const pendingAgain = new Promise<void>((resolve) => {
        startedAgain = resolve;
    });
    const heldAgain = new Promise<void>((resolve) => {
        releaseAgain = resolve;
    });
    await page.unroute(`${server}/v1/playlists?view=meta`);
    await page.route(`${server}/v1/playlists?view=meta`, async (route) => {
        startedAgain();
        await heldAgain;
        await route.fulfill({ json: [] }).catch(() => undefined);
    });
    await page.getByRole('button', { name: 'Refresh library now' }).click();
    await pendingAgain;
    await page.getByRole('button', { name: 'Disconnect library' }).click();
    releaseAgain();
    await expect(
        page.getByRole('region', { name: 'Server library' }).getByRole('status')
    ).toContainText('Disconnected');
    expect((await snapshot(page)).library).toBeUndefined();
    expect((await snapshot(page)).sources[0].name).toBe('TV xtream');
});

test('repointing a server row separates old favorites and resume from the new account', async ({
    page,
    request,
}) => {
    await put(request, 'account', {
        serverUrl: xtream,
        username: 'user1',
        password: 'pass1',
    });
    await start(page);
    await addSource(page, 'xtream');
    await connect(page);
    const original = (await snapshot(page)).activeId;
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await page
        .getByRole('button', { name: '♡ Add to favorites', exact: true })
        .click();
    await expect
        .poll(async () => (await snapshot(page)).favorites.length)
        .toBe(1);
    await page.locator('[data-focus="detail-play"]').click();
    await expect
        .poll(async () => (await snapshot(page)).history[0]?.item.sourceId)
        .toBe(original);
    await backFromPlayback(page);
    await expect(page.locator('.detail-hero')).toBeVisible();
    const savedFavorite = (await snapshot(page)).favorites[0];
    await put(request, 'account', {
        serverUrl: xtream,
        username: 'large',
        password: 'large',
    });
    await page.evaluate(() =>
        document.dispatchEvent(new Event('visibilitychange'))
    );
    await expect
        .poll(async () => (await snapshot(page)).activeId)
        .not.toBe(original);
    await expect(page.locator('.detail-hero')).toHaveCount(0);
    const replacement = (await snapshot(page)).activeId;
    expect((await snapshot(page)).favorites[0]).toEqual(savedFavorite);
    expect((await snapshot(page)).history[0].item.sourceId).toBe(original);
    await nav(page, 'Favorites');
    await expect(page.locator('.poster-card')).toHaveCount(1);
    await expect(page.locator('.poster-card')).toContainText('TV xtream');
    await page.locator('.poster-card').click();
    await expect(page.locator('.detail-hero')).toBeVisible();
    expect((await snapshot(page)).activeId).toBe(original);
    await expect(page.locator('video[src],video source')).toHaveCount(0);
    await chooseTv(page, 'Active source', replacement);
    await expect(page.locator('.detail-hero')).toHaveCount(0);
    await expect(page.locator('.loading')).toBeHidden();
    await page.locator('.poster-card').first().click();
    await page.locator('[data-focus="detail-play"]').click();
    await expect
        .poll(async () => (await snapshot(page)).history[0]?.item.sourceId)
        .toBe(replacement);
    await page.reload();
    await expect
        .poll(async () => (await snapshot(page)).activeId)
        .toBe(replacement);
    expect((await snapshot(page)).favorites[0]).toEqual(savedFavorite);
});

test('linked M3U keeps ungrouped and blank group choices distinct after reload', async ({
    page,
    request,
}, testInfo) => {
    const groups = ['', ' ', '  ', 'Group A', 'Group A ', 'open'];
    await put(request, 'synthetic-m3u', {
        count: groups.length,
        playlist: {
            items: groups.map((title, index) => ({
                name: 'Synthetic item ' + index,
                url: 'https://media.example.test/live/' + index + '.ts',
                ...(title ? { group: { title } } : {}),
            })),
        },
    });
    await start(page);
    await connect(page);
    const tab = page.getByRole('tab', { name: 'Category selections' });
    await tab.click();
    const toggle = page.getByRole('button', { name: /^Choose categories/ });
    const rows = page.locator('[data-focus^="category-selection:"]');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(rows).toHaveCount(0);
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(rows).toHaveCount(groups.length);
    await expect(rows.nth(0)).toContainText('Ungrouped');
    await expect(rows.nth(1)).toContainText('␠');
    await expect(rows.nth(2)).toContainText('␠␠');
    await expect(rows.nth(4)).toContainText('Group A␠');
    await rows.nth(0).focus();
    await page.keyboard.press('Enter');
    await rows.nth(2).click();
    const save = page.getByRole('button', { name: /^Save selections/ });
    const patch = page.waitForRequest(
        (r) =>
            r.method() === 'PATCH' && r.url().includes('/category-selection?')
    );
    await save.click();
    expect((await patch).postDataJSON().changes).toEqual([
        { categoryId: '', enabled: false },
        { categoryId: '  ', enabled: false },
    ]);
    await expect(save).toBeDisabled();
    await expect(page.getByRole('tabpanel').getByRole('status')).toHaveText(
        'Category selections saved.'
    );
    await page.reload();
    await nav(page, 'Settings');
    await tab.click();
    await toggle.click();
    await expect(toggle).toHaveText('Choose categories (4/6)');
    for (const [i, id] of groups.entries()) {
        await expect(rows.nth(i)).toHaveAttribute(
            'aria-pressed',
            String(id !== '' && id !== '  ')
        );
    }
    await rows.first().focus();
    await page.screenshot({ path: testInfo.outputPath('tv-m3u-groups.png') });
});

test('linked Stalker shows only the verified movie group and rejects an unverified second page', async ({
    page,
    request,
}, testInfo) => {
    // The local marketing-demo portal has 17 synthetic titles in this group.
    await put(request, 'stalker', {
        portalUrl: `${stalker}/server/load.php`,
        macAddress: '00:1A:79:00:00:07',
    });
    const instance = await (await request.get(`${server}/v1/instance`)).json();
    const auth = {
        ...headers,
        'x-iptvnator-instance-id': instance.instanceId,
    };
    const url = `${server}/v1/playlists/stalker/category-selection?section=movie&scope=shared`;
    const current = await request.get(url, { headers: auth });
    expect(current.ok()).toBeTruthy();
    const { address, etag } = await current.json();
    const saved = await request.patch(url, {
        headers: { ...auth, 'If-Match': etag },
        data: {
            sourceIncarnation: address.sourceIncarnation,
            defaultEnabled: false,
            changes: [{ categoryId: '2904', enabled: true }],
        },
    });
    expect(saved.ok()).toBeTruthy();

    await start(page);
    const groups = new Set<string | null>();
    await page.route(`${backend}/stalker?**`, async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (
            params.get('type') !== 'vod' ||
            params.get('action') !== 'get_ordered_list'
        )
            return route.fallback();
        groups.add(params.get('category'));
        if (params.get('sortby') !== 'name' || params.get('p') !== '2')
            return route.fallback();
        const response = await route.fetch();
        const json = await response.json();
        delete json.payload.js.data[0].category_id;
        await route.fulfill({ response, json });
    });
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    await connect(page);
    await nav(page, 'Movies');
    const grid = page.locator('.virtual-collection');
    await expect(grid).toHaveAttribute('data-loaded', '17');
    await page.getByRole('combobox', { name: 'Category' }).click();
    const options = page
        .getByRole('dialog', { name: 'Category' })
        .getByRole('option');
    await expect(options).toHaveCount(2);
    await options.filter({ hasText: 'Documentary & Drama' }).click();
    await expect(grid).toHaveAttribute('data-loaded', '17');
    await expect(page.locator('.poster-card').first()).toBeVisible();
    await expect
        .poll(() =>
            page
                .locator('.poster-art img')
                .first()
                .evaluate((img: HTMLImageElement) => img.naturalWidth)
        )
        .toBeGreaterThan(0);
    await page.screenshot({ path: testInfo.outputPath('tv-stalker.png') });

    await chooseTv(page, 'Sort by', 'title');
    await expect(grid.getByRole('alert')).toContainText(
        'cannot safely combine'
    );
    await expect(page.locator('.poster-card')).toHaveCount(0);
    expect([...groups]).toEqual(['2904']);
});
