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
    moreAction,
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
const activity = (page: Page) =>
    page.getByRole('region', { name: 'Server viewing progress', exact: true });
async function enable(page: Page, profile: ServerProfile, wait = true) {
    await settings(page);
    await chooseTv(page, 'Viewing progress', 'server');
    await expect
        .poll(
            async () => (await state(page, profile))?.activityReadConsent?.scope
        )
        .toBe(profile.scope);
    if (wait)
        await expect(activity(page).getByRole('status')).toHaveText(
            'Server progress received'
        );
}
async function detail(page: Page, label: string) {
    await nav(page, 'Movies');
    await fillTvField(page.getByLabel('Search this source'), movieTitle);
    await page
        .locator('.poster-grid .poster-card')
        .filter({ hasText: movieTitle })
        .first()
        .click();
    await expect(page.locator('[data-focus="detail-play"]')).toContainText(
        label
    );
}
async function rows(request: APIRequestContext, scope: string) {
    const response = await request.get(
        server +
            '/v1/activity/sources/source/items?scope=' +
            encodeURIComponent(scope),
        { headers }
    );
    expect(response.ok()).toBeTruthy();
    return (await response.json()).entries;
}
async function seed(
    request: APIRequestContext,
    profile: ServerProfile,
    seconds: number,
    watched: boolean
) {
    const response = await request.post(server + '/v1/activity/operations', {
        headers,
        data: {
            address: {
                instanceId,
                scope: profile.scope,
                sourceId: 'source',
                sourceIncarnation: incarnation,
                content: { provider: 'xtream', kind: 'vod', id: movie },
            },
            operation: {
                kind: 'import',
                operationId: 'seed-' + incarnation + '-' + profile.scope,
                deviceId: 'synthetic-phone',
                expectedRevision: 0,
                watched,
                resume: { positionSeconds: seconds, durationSeconds: 30 },
                positionMetadata: {
                    contentXtreamId: Number(movie),
                    title: 'Synthetic remote movie',
                },
            },
        },
    });
    expect(response.ok()).toBeTruthy();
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
                    title: 'Synthetic activity source',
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
    robin = await create('Robin activity', '#567d65');
    taylor = await create('Taylor activity', '#8562a5');
    incarnation = (
        await (
            await request.get(server + '/v1/activity/sources/source', {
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
    await seed(request, robin, 8, false);
    await seed(request, taylor, 25, true);
    await seed(request, household, 4, false);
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

test('explicit named read resumes actual playback, isolates watched and Default and never uploads local activity', async ({
    page,
    request,
}, testInfo) => {
    const requested: string[] = [];
    const mutations: string[] = [];
    page.on('request', (event) => {
        if (!event.url().includes('/v1/activity/')) return;
        if (event.method() !== 'GET') mutations.push(event.url());
        if (event.url().includes('/items'))
            requested.push(
                new URL(event.url()).searchParams.get('scope') || 'shared'
            );
    });
    await connect(page);
    await choose(page, robin);
    await detail(page, 'Watch now');
    expect(requested).toEqual([]);
    await enable(page, robin);
    await page.screenshot({
        path:
            process.env['TV_PROFILE_ACTIVITY_SCREENSHOT'] ||
            testInfo.outputPath('server-activity.png'),
    });
    await nav(page, 'Home');
    await expect(
        page.getByText('Synthetic remote movie').first()
    ).toBeVisible();
    expect((await state(page, robin))?.positions).toEqual({});
    expect((await state(page, robin))?.history).toEqual([]);
    await detail(page, 'Resume from 0:08');
    await page.locator('[data-focus="detail-play"]').click();
    const video = page.locator('video');
    await expect
        .poll(() =>
            video.evaluate(
                (v: HTMLVideoElement) => !v.seeking && v.currentTime >= 8
            )
        )
        .toBe(true);
    await backFromPlayback(page);
    await expect
        .poll(async () =>
            Object.values((await state(page, robin))?.positions ?? {}).some(
                (p) => p.seconds >= 8 && !p.activityRemote
            )
        )
        .toBe(true);
    await choose(page, taylor);
    await detail(page, 'Watch now');
    await enable(page, taylor);
    await detail(page, 'Watch again');
    expect((await state(page, taylor))?.positions).toEqual({});
    expect(requested).toContain(robin.scope);
    expect(requested).toContain(taylor.scope);
    expect(requested).not.toContain('shared');
    await choose(page, household);
    await detail(page, 'Watch now');
    await enable(page, household);
    await detail(page, 'Resume from 0:04');
    expect(requested).toContain('shared');
    const count = requested.length;
    await page.reload();
    await expect(
        page.getByRole('dialog', { name: "Who's watching?" })
    ).toBeVisible();
    expect(requested.length).toBe(count);
    await choose(page, taylor);
    await detail(page, 'Watch again');
    expect(
        requested.slice(count).every((scope) => scope === taylor.scope)
    ).toBe(true);
    expect(mutations).toEqual([]);
    expect(
        (await rows(request, robin.scope))[0].state.resume.positionSeconds
    ).toBe(8);
    expect((await rows(request, taylor.scope))[0].state.watched).toBe(true);
    expect(
        (await rows(request, 'shared'))[0].state.resume.positionSeconds
    ).toBe(4);
});

test('local watched override survives refresh and disabling read without changing server state', async ({
    page,
    request,
}) => {
    await connect(page);
    await choose(page, robin);
    await enable(page, robin);
    await detail(page, 'Resume from 0:08');
    await moreAction(page, 'Mark watched');
    await expect(page.locator('[data-focus="detail-play"]')).toContainText(
        'Watch again'
    );
    await settings(page);
    await activity(page)
        .getByRole('button', { name: 'Refresh viewing progress' })
        .click();
    await expect(activity(page).getByRole('status')).toHaveText(
        'Server progress received'
    );
    await detail(page, 'Watch again');
    await settings(page);
    await chooseTv(page, 'Viewing progress', 'local');
    await expect
        .poll(async () => (await state(page, robin))?.activityReadConsent)
        .toBeUndefined();
    await detail(page, 'Watch again');
    expect((await rows(request, robin.scope))[0].state.watched).toBe(false);
});

test('late profile read and foreign response cannot populate another profile or fall back to Default', async ({
    page,
    request,
}) => {
    await connect(page);
    await choose(page, robin);
    let release!: () => void;
    let captured!: () => void;
    const held = new Promise<void>((resolve) => {
        release = resolve;
    });
    const started = new Promise<void>((resolve) => {
        captured = resolve;
    });
    const list = '**/v1/activity/sources/source/items?*';
    await page.route(list, async (route) => {
        if (
            new URL(route.request().url()).searchParams.get('scope') !==
            robin.scope
        )
            return route.fallback();
        captured();
        await held;
        await route.continue().catch(() => undefined);
    });
    await enable(page, robin, false);
    await started;
    try {
        await choose(page, taylor);
        await detail(page, 'Watch now');
        await enable(page, taylor);
        await detail(page, 'Watch again');
    } finally {
        release();
    }
    await page.unroute(list);
    const foreign = await rows(request, 'shared');
    const queried: string[] = [];
    await page.route(list, async (route) => {
        queried.push(
            new URL(route.request().url()).searchParams.get('scope') || 'shared'
        );
        await route.fulfill({ json: { entries: foreign } });
    });
    await settings(page);
    await activity(page)
        .getByRole('button', { name: 'Refresh viewing progress' })
        .click();
    await expect(activity(page).getByRole('status')).toHaveText(
        'Server progress unavailable'
    );
    await detail(page, 'Watch now');
    expect(queried).toEqual([taylor.scope]);
    expect((await state(page, taylor))?.positions).toEqual({});
    await page.unroute(list);
    await page.route(list, (route) => route.abort());
    await settings(page);
    await activity(page)
        .getByRole('button', { name: 'Refresh viewing progress' })
        .click();
    await expect(activity(page).getByRole('status')).toHaveText(
        'Server progress unavailable'
    );
    await detail(page, 'Watch now');
    await page.unroute(list);
    await settings(page);
    await activity(page)
        .getByRole('button', { name: 'Refresh viewing progress' })
        .click();
    await expect(activity(page).getByRole('status')).toHaveText(
        'Server progress received'
    );
    await detail(page, 'Watch again');
});
