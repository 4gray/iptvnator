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

test('server History hydrates a remote-only cover by exact ID without importing local history', async ({
    page,
}) => {
    await connect(page);
    await choose(page, household);
    await settings(page);
    const pane = page.locator('form').filter({
        has: page.getByRole('heading', { name: 'Search and browsing' }),
    });
    await expect(
        pane.getByText('Use my server requires a compatible Xtream source')
    ).toHaveCount(0);
    await chooseTv(page, 'Search and browsing', 'server');
    await pane.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(pane.getByRole('status')).toHaveText('Saved.');
    await choose(page, robin);
    await enable(page, robin);
    await page.route('https://picsum.photos/**', (route) =>
        route.fulfill({
            contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="45"><rect width="30" height="45" fill="blue"/></svg>',
        })
    );
    const requested: string[][] = [];
    page.on('request', (event) => {
        const url = new URL(event.url());
        const ids = url.searchParams.get('ids');
        if (url.pathname.endsWith('/catalog') && ids)
            requested.push(JSON.parse(ids));
    });
    // The remote snapshot title differs from the provider's actual name.
    await show(page, 'Robin remote film');
    await expect.poll(() => requested.flat()).toContain(movie);
    await expect(
        page.locator('.history-list .resume-card img')
    ).toHaveAttribute('src', /picsum\.photos/);
    expect((await state(page, robin))?.history).toEqual([]);
    await expect(page.locator('.history-list .resume-card')).toHaveCount(1);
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

async function enableWrite(page: Page, profile: ServerProfile) {
    await settings(page);
    await chooseTv(page, 'Recently viewed', 'write');
    await expect
        .poll(
            async () => (await state(page, profile))?.historyReadConsent?.mode
        )
        .toBe('write');
    await expect
        .poll(
            async () =>
                (await state(page, profile))?.historyReadConsent?.contexts
                    ?.length
        )
        .toBe(1);
    await expect(
        history(page).getByText('Server history received', { exact: true })
    ).toBeVisible();
}
async function playLocal(page: Page) {
    await nav(page, 'Movies');
    await fillTvField(page.getByLabel('Search this source'), movieTitle);
    await page
        .locator('.poster-grid .poster-card')
        .filter({ hasText: movieTitle })
        .first()
        .click();
    await page.locator('[data-focus="detail-play"]').click();
    await expect
        .poll(() =>
            page
                .locator('video')
                .evaluate((video: HTMLVideoElement) => video.currentTime > 1)
        )
        .toBeTruthy();
    await backFromPlayback(page);
}
async function serverRows(request: APIRequestContext, profile: ServerProfile) {
    const query =
        profile.scope === 'shared'
            ? ''
            : '?scope=' + encodeURIComponent(profile.scope);
    const serialized = await (
        await request.get(server + '/v1/history/sources/source' + query, {
            headers,
        })
    ).json();
    return serialized.state.items.filter(
        (item: { removed: boolean; revision: number }) =>
            !item.removed && item.revision > serialized.state.cleared
    );
}

test('server history removal restores the owner card on cancel and safe History focus after removing it', async ({
    page,
    request,
}) => {
    await connect(page);
    await choose(page, robin);
    await enableWrite(page, robin);
    await show(page, 'Robin remote film');
    const card = page.locator('.history-list .resume-card');
    await expect(card).toHaveCount(1);
    await card.focus();
    await page.keyboard.press('Enter');
    const menu = page.getByRole('dialog', { name: 'Robin remote film' });
    const openConfirm = menu.getByRole('button', {
        name: 'Remove from server history',
        exact: true,
    });
    await openConfirm.focus();
    await page.keyboard.press('Enter');
    const confirm = page.getByRole('dialog', {
        name: 'Remove from server history?',
    });
    const cancel = confirm.getByRole('button', { name: 'Cancel' });
    await expect(cancel).toBeFocused();
    // Let the first dialog's scheduled focus restoration run while the
    // confirmation owns focus, as it would during normal remote interaction.
    await page.evaluate(
        () =>
            new Promise<void>((resolve) =>
                requestAnimationFrame(() =>
                    requestAnimationFrame(() => resolve())
                )
            )
    );
    await page.keyboard.press('Escape');
    await expect(confirm).toHaveCount(0);
    await expect(card).toBeFocused();
    expect(await serverRows(request, robin)).toHaveLength(1);

    // One remote OK reopens the original card without an extra directional key.
    await page.keyboard.press('Enter');
    await expect(menu).toBeVisible();
    await openConfirm.focus();
    await page.keyboard.press('Enter');
    await expect(cancel).toBeFocused();
    const remove = confirm.getByRole('button', {
        name: 'Remove from server history',
        exact: true,
    });
    await remove.focus();
    await page.keyboard.press('Enter');
    await expect(confirm).toHaveCount(0);
    await expect(card).toHaveCount(0);
    await expect(
        page.getByText('Your viewing history is empty.')
    ).toBeVisible();
    await expect(page.locator('[data-focus="nav:history"]')).toBeFocused();
    await expect(page.locator('[data-focus="nav:history"]')).toHaveAttribute(
        'aria-current',
        'page'
    );
    expect(await serverRows(request, robin)).toHaveLength(0);
    expect((await state(page, robin))?.history).toEqual([]);
    expect(await serverRows(request, taylor)).toHaveLength(1);
});

test('durable shared touch is explicitly opted in, isolated and rejects replay across a remote clear; server controls preserve local archive', async ({
    page,
    request,
}, testInfo) => {
    const posted: string[] = [];
    page.on('request', (event) => {
        if (
            event.url().includes('/v1/history/operations') &&
            event.method() === 'POST'
        )
            posted.push(event.postDataJSON().scope.personalScope ?? 'shared');
    });
    await connect(page);
    await choose(page, robin);
    await playLocal(page);
    expect(posted).toEqual([]);
    await enableWrite(page, robin);
    await page.screenshot({
        path:
            process.env['TV_PROFILE_HISTORY_WRITE_SCREENSHOT'] ||
            testInfo.outputPath('history-write.png'),
    });
    expect(posted).toEqual([]); // No historical archive import.
    await page.route('**/v1/history/operations', (route) => route.abort());
    await playLocal(page);
    await settings(page);
    await expect(
        history(page).getByRole('region', { name: 'Outgoing recently viewed' })
    ).toContainText('pending');
    await expect
        .poll(async () => (await state(page, robin))?.history.length)
        .toBe(1);
    await mutate(request, robin, 'clear');
    await page.reload();
    await choose(page, taylor);
    await enableWrite(page, taylor);
    await page.unroute('**/v1/history/operations');
    await playLocal(page);
    await expect
        .poll(async () =>
            (await serverRows(request, taylor)).some(
                (row: { snapshot: { title: string } }) =>
                    row.snapshot.title === movieTitle
            )
        )
        .toBeTruthy();
    expect(await serverRows(request, robin)).toEqual([]);
    expect(posted).not.toContain('shared');
    await choose(page, robin);
    await settings(page);
    await expect(
        history(page).getByText('Server history received', { exact: true })
    ).toBeVisible();
    await expect
        .poll(() => posted.filter((scope) => scope === robin.scope).length)
        .toBeGreaterThan(1);
    await expect
        .poll(async () => (await serverRows(request, robin)).length)
        .toBe(0); // old touch cannot cross the clear revision.
    expect((await state(page, robin))?.history.length).toBe(1);
    await playLocal(page);
    await expect
        .poll(async () => (await serverRows(request, robin)).length)
        .toBe(1);
    await nav(page, 'History');
    await page.locator('.history-list .resume-card').first().click();
    await page
        .getByRole('button', {
            name: 'Remove from server history',
            exact: true,
        })
        .click();
    const remove = page.getByRole('dialog', {
        name: 'Remove from server history?',
    });
    await remove.getByRole('button', { name: 'Cancel' }).click();
    expect((await serverRows(request, robin)).length).toBe(1);
    await page.locator('.history-list .resume-card').first().click();
    await page
        .getByRole('button', {
            name: 'Remove from server history',
            exact: true,
        })
        .click();
    await remove
        .getByRole('button', {
            name: 'Remove from server history',
            exact: true,
        })
        .click();
    await expect
        .poll(async () => (await serverRows(request, robin)).length)
        .toBe(0);
    expect((await state(page, robin))?.history.length).toBe(1);
    expect(
        Object.keys((await state(page, robin))?.positions ?? {}).length
    ).toBe(1);
    await playLocal(page);
    await expect
        .poll(async () => (await serverRows(request, robin)).length)
        .toBe(1);
    await settings(page);
    await history(page)
        .getByRole('button', {
            name: 'Clear server history: Synthetic history source',
        })
        .click();
    await page
        .getByRole('dialog', { name: 'Clear server history?' })
        .getByRole('button', { name: 'Clear server history', exact: true })
        .click();
    await expect
        .poll(async () => (await serverRows(request, robin)).length)
        .toBe(0);
    expect((await serverRows(request, taylor)).length).toBe(1);
    expect((await serverRows(request, household)).length).toBe(1);
    expect(posted).not.toContain('shared');
});

test('held server receipt cannot cross profile or consent changes and old generation does not replay', async ({
    page,
    request,
}) => {
    await connect(page);
    await choose(page, robin);
    await enableWrite(page, robin);
    let release!: () => void, held!: () => void;
    const gate = new Promise<void>((resolve) => {
            release = resolve;
        }),
        intercepted = new Promise<void>((resolve) => {
            held = resolve;
        });
    let robinWrites = 0;
    await page.route('**/v1/history/operations', async (route) => {
        if (
            route.request().postDataJSON().scope.personalScope !== robin.scope
        ) {
            await route.continue();
            return;
        }
        robinWrites++;
        const response = await route.fetch();
        held();
        await gate;
        await route.fulfill({ response }).catch(() => undefined);
    });
    await playLocal(page);
    await intercepted;
    await choose(page, taylor);
    await enableWrite(page, taylor);
    await show(page, 'Taylor remote film');
    release();
    await expect(
        page.getByText('Robin remote film', { exact: true })
    ).toHaveCount(0);
    await choose(page, robin);
    await settings(page);
    await chooseTv(page, 'Recently viewed', 'local');
    await chooseTv(page, 'Recently viewed', 'write');
    await expect(
        history(page).getByText('Server history received', { exact: true })
    ).toBeVisible();
    // Returning to Robin can legitimately retry its original operation once before opt-out;
    // the new generation itself must not send another operation or upload raw local history.
    const after = robinWrites;
    await history(page)
        .getByRole('button', { name: 'Refresh recently viewed' })
        .click();
    await expect(
        history(page).getByText('Server history received', { exact: true })
    ).toBeVisible();
    expect(robinWrites).toBe(after);
    expect((await serverRows(request, taylor))[0].snapshot.title).toBe(
        'Taylor remote film'
    );
});

test('offline touch is delivered exactly once after restart of the same verified profile; new consent never replays older intent', async ({
    page,
    request,
}) => {
    await connect(page);
    await choose(page, robin);
    await enableWrite(page, robin);
    const before = await serverRows(request, robin);
    const revision = before[0].revision;
    await page.route('**/v1/history/operations', (route) => route.abort());
    await playLocal(page);
    await settings(page);
    await expect(
        history(page).getByRole('region', { name: 'Outgoing recently viewed' })
    ).toContainText(/pending|retry/);
    await page.reload();
    await choose(page, robin);
    await page.unroute('**/v1/history/operations');
    await settings(page);
    await history(page)
        .getByRole('button', { name: 'Refresh recently viewed' })
        .click();
    await expect
        .poll(async () => (await serverRows(request, robin))[0].revision)
        .toBe(revision + 1);
    await page.route('**/v1/history/operations', (route) => route.abort());
    await playLocal(page);
    await settings(page);
    await expect(
        history(page).getByRole('region', { name: 'Outgoing recently viewed' })
    ).toContainText(/pending|retry/);
    await chooseTv(page, 'Recently viewed', 'local');
    await chooseTv(page, 'Recently viewed', 'write');
    await expect(
        history(page).getByText('Server history received', { exact: true })
    ).toBeVisible();
    await page.unroute('**/v1/history/operations');
    await history(page)
        .getByRole('button', { name: 'Refresh recently viewed' })
        .click();
    await expect(
        history(page).getByText('Server history received', { exact: true })
    ).toBeVisible();
    expect((await serverRows(request, robin))[0].revision).toBe(revision + 1);
});

test('explicit Default sharing sends legacy history scope and can share viewing progress independently in the same playback', async ({
    page,
    request,
}) => {
    await connect(page);
    await choose(page, household);
    await enableWrite(page, household);
    await chooseTv(page, 'Viewing progress', 'write');
    await expect
        .poll(
            async () =>
                (await state(page, household))?.activityReadConsent?.contexts
                    ?.length
        )
        .toBe(1);
    const prior = (await serverRows(request, household))[0].revision;
    const historyRequests: string[] = [];
    const activityRequests: string[] = [];
    page.on('request', (event) => {
        if (event.method() !== 'POST') return;
        if (event.url().includes('/v1/history/operations'))
            historyRequests.push(
                event.postDataJSON().scope.personalScope ?? 'shared'
            );
        if (event.url().includes('/v1/activity/operations'))
            activityRequests.push(event.postDataJSON().address.scope);
    });
    await playLocal(page);
    await expect
        .poll(async () => (await serverRows(request, household))[0].revision)
        .toBe(prior + 1);
    await expect.poll(() => activityRequests.length).toBeGreaterThan(0);
    expect(historyRequests).toEqual(['shared']);
    expect(activityRequests.every((scope) => scope === 'shared')).toBeTruthy();
    expect((await serverRows(request, robin))[0].snapshot.title).toBe(
        'Robin remote film'
    );
    expect((await serverRows(request, taylor))[0].snapshot.title).toBe(
        'Taylor remote film'
    );
    expect((await state(page, household))?.history.length).toBe(1);
});
