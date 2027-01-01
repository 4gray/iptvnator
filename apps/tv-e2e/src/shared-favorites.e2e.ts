import {
    test,
    expect,
    type Page,
    type APIRequestContext,
} from '@playwright/test';
import type { UserData } from '@iptvnator/tv/util';
import { tvOrigins } from '../ports';
import { start, nav, fillTvField, chooseTv, backend, xtream } from './helpers';
const server = tvOrigins.library;
const auth = { Authorization: 'Bearer tv-library-test' };
async function snapshot(page: Page): Promise<UserData> {
    return page.evaluate(
        () =>
            new Promise((resolve) => {
                const request = indexedDB.open('iptvnator-tv-user-data');
                request.onsuccess = () => {
                    const db = request.result;
                    const tx = db.transaction('state');
                    const row = tx.objectStore('state').get('user');
                    tx.oncomplete = () => {
                        resolve(row.result.data);
                        db.close();
                    };
                };
            })
    );
}
async function settings(page: Page) {
    await nav(page, 'Settings');
    await page
        .getByRole('tab', { name: 'Library & sync', exact: false })
        .click();
}
async function connect(page: Page) {
    await start(page);
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    await settings(page);
    await fillTvField(page.getByLabel('Library server URL'), server);
    await fillTvField(
        page.getByLabel('Library access token (if required)'),
        'tv-library-test'
    );
    await page
        .getByRole('button', { name: 'Connect library', exact: true })
        .click();
    await expect
        .poll(async () => (await snapshot(page)).sources.length)
        .toBe(1);
}
async function entries(request: APIRequestContext) {
    const instance = await (await request.get(`${server}/v1/instance`)).json();
    const headers = { ...auth, 'x-iptvnator-instance-id': instance.instanceId };
    const response = await request.get(
        `${server}/v1/favorites/sources/source/items`,
        { headers }
    );
    expect(response.ok()).toBeTruthy();
    return (await response.json()).entries as { state: { member: boolean } }[];
}
async function saveLocalMovie(page: Page) {
    await nav(page, 'Movies');
    await page.locator('.poster-grid .poster-card').first().click();
    await page.locator('[data-focus="favorite"]').click();
    await expect
        .poll(async () => (await snapshot(page)).favorites.length)
        .toBe(1);
}
async function enable(page: Page, upload: boolean) {
    await settings(page);
    await chooseTv(page, 'Favorites', 'shared');
    const dialog = page.getByRole('dialog', {
        name: 'Share favorites from this TV?',
    });
    if (await dialog.isVisible())
        await dialog
            .getByRole('button', {
                name: upload ? 'Upload TV favorites' : 'Keep on this TV only',
                exact: true,
            })
            .click();
    await expect
        .poll(async () => (await snapshot(page)).favoritesMode)
        .toBe('shared');
    await expect(
        page
            .getByRole('region', { name: 'Shared favorites', exact: true })
            .getByRole('status')
    ).toContainText('Synced');
}
test.beforeEach(async ({ request }) => {
    expect(
        (await request.delete(`${server}/v1/playlists`, { headers: auth })).ok()
    ).toBeTruthy();
    expect(
        (
            await request.put(`${server}/v1/playlists/source`, {
                headers: auth,
                data: {
                    _id: 'source',
                    title: 'Synthetic shared source',
                    importDate: '',
                    lastUsage: '',
                    autoRefresh: false,
                    count: 0,
                    serverUrl: xtream,
                    username: 'user1',
                    password: 'pass1',
                },
            })
        ).ok()
    ).toBeTruthy();
});

test('shared favorites receive server items and send removals without changing local history', async ({
    page,
    request,
}) => {
    const instance = await (await request.get(`${server}/v1/instance`)).json();
    const headers = { ...auth, 'x-iptvnator-instance-id': instance.instanceId };
    const context = await (
        await request.get(`${server}/v1/favorites/sources/source`, { headers })
    ).json();
    const catalog = await (
        await request.get(
            `${xtream}/player_api.php?username=user1&password=pass1&action=get_vod_streams`
        )
    ).json();
    const content = {
        provider: 'xtream',
        kind: 'movie',
        id: String(catalog[0].stream_id),
    };
    expect(
        (
            await request.post(`${server}/v1/favorites/operations`, {
                headers,
                data: {
                    address: {
                        instanceId: instance.instanceId,
                        scope: 'shared',
                        sourceId: 'source',
                        sourceIncarnation: context.sourceIncarnation,
                        content,
                    },
                    operation: {
                        operationId: 'seed-shared-movie',
                        deviceId: 'synthetic-other-device',
                        expectedRevision: 0,
                        member: true,
                        snapshot: { title: 'Synthetic shared movie' },
                    },
                },
            })
        ).ok()
    ).toBeTruthy();
    await connect(page);
    expect((await snapshot(page)).favoritesMode).toBe('local');
    await enable(page, false);
    await nav(page, 'Favorites');
    await page
        .locator('.poster-card')
        .filter({ hasText: 'Synthetic shared movie' })
        .click();
    await expect(page.locator('[data-focus="favorite"]')).toHaveAttribute(
        'aria-pressed',
        'true'
    );
    await page.locator('[data-focus="favorite"]').click();
    await expect
        .poll(
            async () =>
                (await entries(request)).filter((entry) => entry.state.member)
                    .length
        )
        .toBe(0);
    expect((await snapshot(page)).history).toEqual([]);
    expect((await snapshot(page)).positions).toEqual({});
});

test('import is explicit and shared removal preserves the local archive', async ({
    page,
    request,
}) => {
    await connect(page);
    await saveLocalMovie(page);
    const original = (await snapshot(page)).favorites;
    await enable(page, false);
    expect(await entries(request)).toEqual([]);
    await page
        .getByRole('button', { name: 'Upload TV favorites', exact: true })
        .click();
    await expect
        .poll(
            async () =>
                (await entries(request)).filter((entry) => entry.state.member)
                    .length
        )
        .toBe(1);
    await nav(page, 'Movies');
    await page.locator('.poster-grid .poster-card').first().click();
    await page.locator('[data-focus="favorite"]').click();
    await expect
        .poll(
            async () =>
                (await entries(request)).filter((entry) => entry.state.member)
                    .length
        )
        .toBe(0);
    expect((await snapshot(page)).favorites).toEqual(original);
    await settings(page);
    await chooseTv(page, 'Favorites', 'local');
    await nav(page, 'Favorites');
    await expect(page.locator('.poster-card')).toHaveCount(1);
});

test('an upload started under old consent cannot resume after disable and re-enable', async ({
    page,
    request,
}) => {
    await connect(page);
    await saveLocalMovie(page);
    await enable(page, false);
    let release!: () => void;
    let captured!: () => void;
    const held = new Promise<void>((resolve) => {
        release = resolve;
    });
    const started = new Promise<void>((resolve) => {
        captured = resolve;
    });
    await page.route('**/v1/favorites/sources/source', async (route) => {
        await page.unroute('**/v1/favorites/sources/source');
        captured();
        await held;
        await route.continue().catch(() => undefined);
    });
    await page
        .getByRole('button', { name: 'Upload TV favorites', exact: true })
        .click();
    await started;
    await chooseTv(page, 'Favorites', 'local');
    await enable(page, false);
    release();
    await page.getByRole('button', { name: 'Refresh favorites now' }).click();
    await expect(
        page
            .getByRole('region', { name: 'Shared favorites', exact: true })
            .getByRole('status')
    ).toContainText('Synced');
    expect(await entries(request)).toEqual([]);
    expect(
        Object.values((await snapshot(page)).sharedFavorites).flatMap(
            (entry) => entry.record.pending
        )
    ).toEqual([]);
});

test('a conflicting TV edit waits for an explicit choice and then uses a new operation', async ({
    page,
    request,
}) => {
    await connect(page);
    await enable(page, false);
    let raced = false;
    await page.route('**/v1/favorites/operations', async (route) => {
        if (!raced) {
            raced = true;
            const command = route.request().postDataJSON();
            const headers = {
                ...auth,
                'x-iptvnator-instance-id': command.address.instanceId,
            };
            for (const [revision, member] of [
                [0, true],
                [1, false],
            ] as const) {
                expect(
                    (
                        await request.post(
                            `${server}/v1/favorites/operations`,
                            {
                                headers,
                                data: {
                                    address: command.address,
                                    operation: {
                                        ...command.operation,
                                        operationId: `other-device-${revision}`,
                                        deviceId: 'other',
                                        expectedRevision: revision,
                                        member,
                                    },
                                },
                            }
                        )
                    ).ok()
                ).toBeTruthy();
            }
        }
        await route.continue();
    });
    await nav(page, 'Movies');
    await page.locator('.poster-grid .poster-card').first().click();
    await page.locator('[data-focus="favorite"]').click();
    await expect
        .poll(async () =>
            Object.values((await snapshot(page)).sharedFavorites).some(
                (entry) => !!entry.record.conflict
            )
        )
        .toBe(true);
    expect(
        (await entries(request)).filter((entry) => entry.state.member)
    ).toEqual([]);
    await settings(page);
    await page
        .getByRole('button', { name: 'Keep TV choice', exact: true })
        .click();
    await expect
        .poll(
            async () =>
                (await entries(request)).filter((entry) => entry.state.member)
                    .length
        )
        .toBe(1);
    await expect(
        page.getByRole('button', { name: 'Keep TV choice', exact: true })
    ).toHaveCount(0);
});
