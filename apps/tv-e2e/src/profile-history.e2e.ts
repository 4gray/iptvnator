import {
    test,
    expect,
    type Page,
    type APIRequestContext,
} from '@playwright/test';
import type { UserData, ProfilePersonalState } from '@iptvnator/tv/util';
import type { ServerProfile } from '@iptvnator/shared/interfaces/profiles';
import { tvOrigins } from '../ports';
import {
    start,
    nav,
    fillTvField,
    chooseTv,
    backend,
    xtream,
    backFromPlayback,
} from './helpers';

const server = tvOrigins.library;
const auth = { Authorization: 'Bearer tv-library-test' };
let instanceId: string;
let headers: Record<string, string>;
let robin: ServerProfile;
let taylor: ServerProfile;
let household: ServerProfile;
let movie: string;
let movieTitle: string;
let incarnation: string;

async function state(
    page: Page,
    profile?: ServerProfile
): Promise<ProfilePersonalState | undefined> {
    const key =
        profile && profile.scope !== 'shared'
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
                const open = indexedDB.open('iptvnator-tv-user-data');
                open.onsuccess = () => {
                    const db = open.result;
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
const history = (page: Page) =>
    page.getByRole('region', { name: 'Server recently viewed', exact: true });
async function enable(page: Page, profile: ServerProfile, wait = true) {
    await settings(page);
    await chooseTv(page, 'Recently viewed', 'server');
    await expect
        .poll(
            async () => (await state(page, profile))?.historyReadConsent?.scope
        )
        .toBe(profile.scope);
    if (wait)
        await expect(history(page).getByRole('status')).toHaveText(
            'Server history received'
        );
}
async function mutate(
    request: APIRequestContext,
    profile: ServerProfile,
    kind: 'touch' | 'remove' | 'clear',
    title = '',
    id = movie
) {
    const query =
        profile.scope === 'shared'
            ? ''
            : '?scope=' + encodeURIComponent(profile.scope);
    const before = await (
        await request.get(server + '/v1/history/sources/source' + query, {
            headers,
        })
    ).json();
    const response = await request.post(server + '/v1/history/operations', {
        headers,
        data: {
            scope: {
                instanceId,
                sourceId: 'source',
                sourceIncarnation: incarnation,
                provider: 'xtream',
                ...(profile.scope === 'shared'
                    ? {}
                    : { personalScope: profile.scope }),
            },
            operation: {
                kind,
                operationId: 'op-' + Date.now() + '-' + Math.random(),
                deviceId: 'synthetic-browser',
                baseRevision: before.state.revision,
                viewedAt: Date.now(),
                ...(kind === 'clear'
                    ? {}
                    : { reference: { provider: 'xtream', kind: 'movie', id } }),
                ...(kind === 'touch' ? { snapshot: { title } } : {}),
            },
        },
    });
    expect(response.ok()).toBeTruthy();
}
async function seed(
    request: APIRequestContext,
    profile: ServerProfile,
    title: string
) {
    await mutate(request, profile, 'touch', title);
}
async function show(page: Page, title: string) {
    await nav(page, 'History');
    await expect(
        page.locator('.history-list').getByText(title, { exact: true })
    ).toBeVisible();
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
                    title: 'Synthetic history source',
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
    const enabled = await request.patch(server + '/v1/profiles', {
        headers,
        data: { enabled: true },
    });
    expect(enabled.ok()).toBeTruthy();
    household = (await enabled.json()).profiles.find(
        (profile: ServerProfile) => profile.scope === 'shared'
    );
    const create = async (name: string, colour: string) => {
        const response = await request.post(server + '/v1/profiles', {
            headers,
            data: { name, colour },
        });
        expect(response.ok()).toBeTruthy();
        return (await response.json()) as ServerProfile;
    };
    robin = await create('Robin history', '#567d65');
    taylor = await create('Taylor history', '#8562a5');
    incarnation = (
        await (
            await request.get(server + '/v1/favorites/sources/source', {
                headers,
            })
        ).json()
    ).sourceIncarnation;
    const catalog = await (
        await request.get(
            xtream +
                '/player_api.php?username=user1&password=pass1&action=get_vod_streams'
        )
    ).json();
    movie = String(catalog[0].stream_id);
    movieTitle = catalog[0].name;
    await seed(request, robin, 'Robin remote film');
    await seed(request, taylor, 'Taylor remote film');
    await seed(request, household, 'Default remote film');
});
test.afterEach(async ({ request }) => {
    for (const profile of [robin, taylor])
        if (profile)
            await request.delete(server + '/v1/profiles/' + profile.id, {
                headers,
            });
    await request.patch(server + '/v1/profiles', {
        headers,
        data: { enabled: false },
    });
});

test('separate opt-in isolates same media across named profiles and Default, remote remove/clear hide remote entries without local mutation', async ({
    page,
    request,
}, testInfo) => {
    const requested: string[] = [];
    const writes: string[] = [];
    page.on('request', (event) => {
        if (!event.url().includes('/v1/history/')) return;
        if (event.method() !== 'GET') writes.push(event.url());
        else
            requested.push(
                new URL(event.url()).searchParams.get('scope') || 'shared'
            );
    });
    await connect(page);
    await choose(page, robin);
    await nav(page, 'History');
    await expect(
        page.getByText('Your viewing history is empty.')
    ).toBeVisible();
    expect(requested).toEqual([]);
    await enable(page, robin);
    await history(page)
        .getByRole('button', { name: 'Refresh recently viewed' })
        .scrollIntoViewIfNeeded();
    await page.screenshot({
        path:
            process.env['TV_PROFILE_HISTORY_SCREENSHOT'] ||
            testInfo.outputPath('server-history.png'),
    });
    await show(page, 'Robin remote film');
    await expect(
        page
            .locator('.history-list')
            .getByText('Recently viewed on server', { exact: true })
    ).toBeVisible();
    await expect(
        page.locator('.history-list').getByText('Unwatched', { exact: true })
    ).toHaveCount(0);
    await page.screenshot({
        path:
            process.env['TV_PROFILE_HISTORY_SCREENSHOT']?.replace(
                /\.png$/,
                '-list.png'
            ) || testInfo.outputPath('server-history-list.png'),
    });
    expect((await state(page, robin))?.history).toEqual([]);
    expect((await state(page, robin))?.positions).toEqual({});
    await nav(page, 'Movies');
    await fillTvField(page.getByLabel('Search this source'), movieTitle);
    await page
        .locator('.poster-grid .poster-card')
        .filter({ hasText: movieTitle })
        .first()
        .click();
    await expect(page.locator('[data-focus="detail-play"]')).toContainText(
        'Watch now'
    );
    await page.locator('[data-focus="detail-play"]').click();
    await expect
        .poll(() =>
            page
                .locator('video')
                .evaluate((v: HTMLVideoElement) => v.currentTime > 1)
        )
        .toBeTruthy();
    await backFromPlayback(page);
    await expect
        .poll(async () => (await state(page, robin))?.history.length)
        .toBe(1);
    await mutate(request, robin, 'touch', 'Separate remote film', '9999');
    await settings(page);
    await history(page)
        .getByRole('button', { name: 'Refresh recently viewed' })
        .click();
    await expect(history(page).getByRole('status')).toHaveText(
        'Server history received'
    );
    await show(page, 'Separate remote film');
    await mutate(request, robin, 'remove', '', '9999');
    await settings(page);
    await history(page)
        .getByRole('button', { name: 'Refresh recently viewed' })
        .click();
    await expect(history(page).getByRole('status')).toHaveText(
        'Server history received'
    );
    await nav(page, 'History');
    await expect(
        page.getByText('Separate remote film', { exact: true })
    ).toHaveCount(0);
    await expect(
        page.getByText(movieTitle, { exact: true }).first()
    ).toBeVisible();
    await mutate(request, robin, 'clear');
    await settings(page);
    await history(page)
        .getByRole('button', { name: 'Refresh recently viewed' })
        .click();
    await expect(history(page).getByRole('status')).toHaveText(
        'Server history received'
    );
    await show(page, movieTitle);
    expect((await state(page, robin))?.history.length).toBe(1);
    await choose(page, taylor);
    await nav(page, 'History');
    await expect(
        page.getByText('Your viewing history is empty.')
    ).toBeVisible();
    await enable(page, taylor);
    await show(page, 'Taylor remote film');
    expect(requested).not.toContain('shared');
    await choose(page, household);
    await enable(page, household);
    await show(page, 'Default remote film');
    expect(requested).toContain(robin.scope);
    expect(requested).toContain(taylor.scope);
    expect(requested).toContain('shared');
    expect(writes).toEqual([]);
    const requestsBeforeReload = requested.length;
    await page.reload();
    await expect(
        page.getByRole('dialog', { name: "Who's watching?" })
    ).toBeVisible();
    expect(requested.length).toBe(requestsBeforeReload);
    await choose(page, taylor);
    await show(page, 'Taylor remote film');
    expect(
        requested
            .slice(requestsBeforeReload)
            .every((value) => value === taylor.scope)
    ).toBe(true);
    await settings(page);
    await chooseTv(page, 'Recently viewed', 'local');
    await nav(page, 'History');
    await expect(
        page.getByText('Your viewing history is empty.')
    ).toBeVisible();
    expect((await state(page, taylor))?.activityReadConsent).toBeUndefined();
});

test('late history response from old profile cannot appear in new owner and offline removes remote projection', async ({
    page,
}) => {
    await connect(page);
    await choose(page, robin);
    let release!: () => void;
    let held!: () => void;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    const intercepted = new Promise<void>((resolve) => {
        held = resolve;
    });
    await page.route('**/v1/history/sources/source?*', async (route) => {
        if (
            new URL(route.request().url()).searchParams.get('scope') ===
            robin.scope
        ) {
            const response = await route.fetch();
            held();
            await gate;
            await route.fulfill({ response }).catch(() => undefined);
        } else await route.continue();
    });
    await enable(page, robin, false);
    await intercepted;
    await choose(page, taylor);
    await enable(page, taylor);
    await show(page, 'Taylor remote film');
    release();
    await expect(
        page.getByText('Robin remote film', { exact: true })
    ).toHaveCount(0);
    await page.unroute('**/v1/history/sources/source?*');
    await page.route('**/v1/history/sources/source?*', (route) =>
        route.abort()
    );
    await settings(page);
    await history(page)
        .getByRole('button', { name: 'Refresh recently viewed' })
        .click();
    await expect(history(page).getByRole('status')).toHaveText(
        'Server history unavailable'
    );
    await nav(page, 'History');
    await expect(
        page.getByText('Taylor remote film', { exact: true })
    ).toHaveCount(0);
    expect((await state(page, taylor))?.history).toEqual([]);
});
