import {
    test,
    expect,
    type Page,
    type APIRequestContext,
} from '@playwright/test';
import type { ProfilePersonalState, UserData } from '@iptvnator/tv/util';
import type { ServerProfile } from '@iptvnator/shared/interfaces/profiles';
import { tvOrigins } from '../ports';
import { start, nav, fillTvField, chooseTv, backend, xtream } from './helpers';

const server = tvOrigins.library;
const auth = { Authorization: 'Bearer tv-library-test' };
let instanceId: string;
let headers: Record<string, string>;
let robin: ServerProfile;
let taylor: ServerProfile;

async function state(
    page: Page,
    profile?: ServerProfile
): Promise<ProfilePersonalState> {
    const key = profile
        ? JSON.stringify([
              'profile-personal-state',
              server,
              instanceId,
              profile.scope,
          ])
        : 'user';
    return page.evaluate(
        (record) =>
            new Promise((resolve) => {
                const request = indexedDB.open('iptvnator-tv-user-data');
                request.onsuccess = () => {
                    const db = request.result;
                    const tx = db.transaction('state');
                    const row = tx.objectStore('state').get(record);
                    tx.oncomplete = () => {
                        resolve(row.result?.data);
                        db.close();
                    };
                };
            }),
        key
    );
}
async function settings(page: Page) {
    await nav(page, 'Settings');
    await page.getByRole('tab', { name: 'Library & sync' }).click();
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
        .poll(async () => ((await state(page)) as UserData)?.sources.length)
        .toBe(1);
    await page.reload();
}
async function choose(page: Page, profile: ServerProfile) {
    const dialog = page.getByRole('dialog', { name: "Who's watching?" });
    const switcher = page.getByRole('button', { name: /Switch profile:/ });
    await expect(dialog.or(switcher).first()).toBeVisible();
    if (!(await dialog.isVisible())) await switcher.click();
    await dialog
        .getByRole('button', { name: new RegExp(profile.name) })
        .click();
    await expect(dialog).toHaveCount(0);
}
async function enable(page: Page, profile: ServerProfile) {
    await settings(page);
    await chooseTv(page, 'Favorites', 'shared');
    const dialog = page.getByRole('dialog', {
        name: 'Share favorites from this TV?',
    });
    if (await dialog.isVisible()) {
        await dialog
            .getByRole('button', { name: 'Keep on this TV only', exact: true })
            .click();
    }
    await expect
        .poll(async () => (await state(page, profile))?.favoritesMode)
        .toBe('shared');
    await expect(
        page
            .getByRole('region', { name: 'Shared favorites', exact: true })
            .getByRole('status')
    ).toContainText('Synced');
}
async function entries(request: APIRequestContext, scope: string) {
    const response = await request.get(
        server +
            '/v1/favorites/sources/source/items?scope=' +
            encodeURIComponent(scope),
        { headers }
    );
    expect(response.ok()).toBeTruthy();
    return (await response.json()).entries as { state: { member: boolean } }[];
}
async function seed(request: APIRequestContext, scope: string, title: string) {
    const context = await (
        await request.get(server + '/v1/favorites/sources/source', { headers })
    ).json();
    const catalog = await (
        await request.get(
            xtream +
                '/player_api.php?username=user1&password=pass1&action=get_vod_streams'
        )
    ).json();
    expect(
        (
            await request.post(server + '/v1/favorites/operations', {
                headers,
                data: {
                    address: {
                        instanceId,
                        scope,
                        sourceId: 'source',
                        sourceIncarnation: context.sourceIncarnation,
                        content: {
                            provider: 'xtream',
                            kind: 'movie',
                            id: String(catalog[0].stream_id),
                        },
                    },
                    operation: {
                        operationId: 'seed-' + scope,
                        deviceId: 'synthetic-device',
                        expectedRevision: 0,
                        member: true,
                        snapshot: { title },
                    },
                },
            })
        ).ok()
    ).toBeTruthy();
}
test.beforeEach(async ({ request }) => {
    instanceId = (await (await request.get(server + '/v1/instance')).json())
        .instanceId;
    headers = { ...auth, 'x-iptvnator-instance-id': instanceId };
    expect(
        (await request.delete(server + '/v1/playlists', { headers: auth })).ok()
    ).toBeTruthy();
    expect(
        (
            await request.put(server + '/v1/playlists/source', {
                headers: auth,
                data: {
                    _id: 'source',
                    title: 'Synthetic profile source',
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
    expect(
        (
            await request.patch(server + '/v1/profiles', {
                headers,
                data: { enabled: true },
            })
        ).ok()
    ).toBeTruthy();
    const create = async (name: string, colour: string) => {
        const response = await request.post(server + '/v1/profiles', {
            headers,
            data: { name, colour },
        });
        expect(response.ok()).toBeTruthy();
        return (await response.json()) as ServerProfile;
    };
    robin = await create('Robin scoped', '#567d65');
    taylor = await create('Taylor scoped', '#8562a5');
});
test.afterEach(async ({ request }) => {
    for (const profile of [robin, taylor]) {
        if (profile)
            await request.delete(server + '/v1/profiles/' + profile.id, {
                headers,
            });
    }
    await request.patch(server + '/v1/profiles', {
        headers,
        data: { enabled: false },
    });
});

test('named sharing receives and removes only the selected profile member', async ({
    page,
    request,
}, testInfo) => {
    await seed(request, robin.scope, 'Synthetic Robin favorite');
    await seed(request, taylor.scope, 'Synthetic Taylor favorite');
    await seed(request, 'shared', 'Synthetic Default favorite');
    await connect(page);
    const requests: string[] = [];
    page.on('request', (event) => {
        if (event.url().includes('/v1/favorites/sources/source/items'))
            requests.push(
                new URL(event.url()).searchParams.get('scope') || 'shared'
            );
    });
    await choose(page, robin);
    await nav(page, 'Favorites');
    await expect(page.getByText('Synthetic Robin favorite')).toHaveCount(0);
    await enable(page, robin);
    await nav(page, 'Favorites');
    await page
        .locator('.poster-card')
        .filter({ hasText: 'Synthetic Robin favorite' })
        .click();
    await expect(page.locator('[data-focus="favorite"]')).toHaveAttribute(
        'aria-pressed',
        'true'
    );
    await page.locator('[data-focus="favorite"]').click();
    await expect
        .poll(
            async () =>
                (await entries(request, robin.scope)).filter(
                    (x) => x.state.member
                ).length
        )
        .toBe(0);
    expect(
        (await entries(request, taylor.scope)).filter((x) => x.state.member)
    ).toHaveLength(1);
    expect(
        (await entries(request, 'shared')).filter((x) => x.state.member)
    ).toHaveLength(1);
    await choose(page, taylor);
    await enable(page, taylor);
    await page.screenshot({
        path:
            process.env['TV_PROFILE_FAVORITES_SCREENSHOT'] ||
            testInfo.outputPath('named-shared-favorites.png'),
    });
    await nav(page, 'Favorites');
    await expect(
        page.getByText('Synthetic Taylor favorite').first()
    ).toBeVisible();
    await expect(page.getByText('Synthetic Robin favorite')).toHaveCount(0);
    await expect(page.getByText('Synthetic Default favorite')).toHaveCount(0);
    expect(requests).toContain(robin.scope);
    expect(requests).toContain(taylor.scope);
    expect(requests).not.toContain('shared');
    expect((await state(page)).sharedFavorites).toEqual({});
});

test('named import remains explicit and disable retains local archive', async ({
    page,
    request,
}) => {
    await connect(page);
    await choose(page, robin);
    await nav(page, 'Movies');
    await page.locator('.poster-grid .poster-card').first().click();
    await page.locator('[data-focus="favorite"]').click();
    await expect
        .poll(async () => (await state(page, robin)).favorites.length)
        .toBe(1);
    await enable(page, robin);
    expect(await entries(request, robin.scope)).toEqual([]);
    await page.getByRole('button', { name: 'Upload TV favorites' }).click();
    await expect
        .poll(
            async () =>
                (await entries(request, robin.scope)).filter(
                    (x) => x.state.member
                ).length
        )
        .toBe(1);
    expect(await entries(request, taylor.scope)).toEqual([]);
    expect(await entries(request, 'shared')).toEqual([]);
    await chooseTv(page, 'Favorites', 'local');
    await expect
        .poll(async () => (await state(page, robin)).favoritesMode)
        .toBe('local');
    expect((await state(page, robin)).favorites).toHaveLength(1);
    expect((await state(page, robin)).favoritesConsent).toBe('');
    await choose(page, taylor);
    await nav(page, 'Favorites');
    await expect(page.locator('.poster-card')).toHaveCount(0);
    await choose(page, robin);
    await nav(page, 'Favorites');
    await expect(page.locator('.poster-card')).toHaveCount(1);
});

test('a named conflict waits for explicit choice in its original profile', async ({
    page,
    request,
}) => {
    await connect(page);
    await choose(page, robin);
    await enable(page, robin);
    let raced = false;
    await page.route('**/v1/favorites/operations', async (route) => {
        const command = route.request().postDataJSON();
        expect(command.address.scope).toBe(robin.scope);
        if (!raced) {
            raced = true;
            for (const [revision, member] of [
                [0, true],
                [1, false],
            ] as const) {
                expect(
                    (
                        await request.post(
                            server + '/v1/favorites/operations',
                            {
                                headers,
                                data: {
                                    address: command.address,
                                    operation: {
                                        ...command.operation,
                                        operationId: 'other-device-' + revision,
                                        deviceId: 'synthetic-other',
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
            Object.values((await state(page, robin)).sharedFavorites).some(
                (e) => !!e.record.conflict
            )
        )
        .toBe(true);
    await choose(page, taylor);
    await enable(page, taylor);
    await expect(
        page.getByRole('button', { name: 'Keep TV choice' })
    ).toHaveCount(0);
    await choose(page, robin);
    await settings(page);
    await page.getByRole('button', { name: 'Keep TV choice' }).click();
    await expect
        .poll(
            async () =>
                (await entries(request, robin.scope)).filter(
                    (e) => e.state.member
                ).length
        )
        .toBe(1);
    expect(await entries(request, taylor.scope)).toEqual([]);
    expect(await entries(request, 'shared')).toEqual([]);
});

test('a delayed named import cannot resume in a different profile or later consent', async ({
    page,
    request,
}) => {
    await connect(page);
    await choose(page, robin);
    await nav(page, 'Movies');
    await page.locator('.poster-grid .poster-card').first().click();
    await page.locator('[data-focus="favorite"]').click();
    await expect
        .poll(async () => (await state(page, robin)).favorites.length)
        .toBe(1);
    await enable(page, robin);
    let release!: () => void;
    let capture!: () => void;
    const held = new Promise<void>((resolve) => {
        release = resolve;
    });
    const started = new Promise<void>((resolve) => {
        capture = resolve;
    });
    await page.route('**/v1/favorites/sources/source', async (route) => {
        await page.unroute('**/v1/favorites/sources/source');
        capture();
        await held;
        await route.continue().catch(() => undefined);
    });
    await page.getByRole('button', { name: 'Upload TV favorites' }).click();
    await started;
    try {
        await choose(page, taylor);
        await enable(page, taylor);
    } finally {
        release();
    }
    await choose(page, robin);
    await settings(page);
    await chooseTv(page, 'Favorites', 'local');
    await enable(page, robin);
    expect(await entries(request, robin.scope)).toEqual([]);
    expect(await entries(request, taylor.scope)).toEqual([]);
    expect(await entries(request, 'shared')).toEqual([]);
    expect((await state(page, robin)).favorites).toHaveLength(1);
    expect(
        Object.values((await state(page, robin)).sharedFavorites).flatMap(
            (e) => e.record.pending
        )
    ).toEqual([]);
});
