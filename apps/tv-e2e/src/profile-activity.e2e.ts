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
    cardAction,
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

const outgoing = (page: Page) =>
    page.getByRole('region', {
        name: 'Outgoing viewing progress',
        exact: true,
    });
async function share(page: Page, profile: ServerProfile) {
    await settings(page);
    await chooseTv(page, 'Viewing progress', 'write');
    await expect
        .poll(
            async () => (await state(page, profile))?.activityReadConsent?.mode
        )
        .toBe('write');
    await expect(
        activity(page).getByText('Server progress received', { exact: true })
    ).toBeVisible();
    await expect(outgoing(page).getByRole('status')).toHaveText(
        'Viewing progress shared'
    );
}
async function playAndSeek(page: Page, from: string, seconds: number) {
    await detail(page, from);
    await page.locator('[data-focus="detail-play"]').click();
    const video = page.locator('video');
    await expect
        .poll(() =>
            video.evaluate(
                (v: HTMLVideoElement) => !v.seeking && v.currentTime >= 0.1
            )
        )
        .toBe(true);
    await page.getByLabel('Playback position').fill(String(seconds));
    await expect
        .poll(() =>
            video.evaluate(
                (v: HTMLVideoElement, target) =>
                    !v.seeking && v.currentTime >= target,
                seconds
            )
        )
        .toBe(true);
    await backFromPlayback(page);
}
test('shared activity writes actual begin/checkpoint and explicit watched/reset only for the selected profile', async ({
    page,
    request,
}, testInfo) => {
    const commands: Array<{
        address: { scope: string };
        operation: {
            kind: string;
            sessionId?: string;
            generation?: number;
            sequence?: number;
        };
    }> = [];
    page.on('request', (event) => {
        if (event.url().endsWith('/v1/activity/operations'))
            commands.push(event.postDataJSON());
    });
    await connect(page);
    await choose(page, robin);
    await share(page, robin);
    await outgoing(page).scrollIntoViewIfNeeded();
    await page.screenshot({
        path:
            process.env['TV_PROFILE_ACTIVITY_WRITE_SCREENSHOT'] ||
            testInfo.outputPath('shared-activity.png'),
    });
    await playAndSeek(page, 'Resume from 0:08', 12);
    await expect
        .poll(async () =>
            Number(
                (await rows(request, robin.scope))[0].state.resume
                    .positionSeconds
            )
        )
        .toBeGreaterThanOrEqual(12);
    const begin = commands.find(
        (command) => command.operation.kind === 'begin'
    );
    const checkpoint = commands.find(
        (command) => command.operation.kind === 'checkpoint'
    );
    expect(begin).toBeDefined();
    expect(checkpoint?.operation.sessionId).toBe(begin?.operation.sessionId);
    expect(checkpoint?.operation.sequence).toBeGreaterThan(0);
    expect(
        commands.every((command) => command.address.scope === robin.scope)
    ).toBe(true);
    await detail(page, 'Resume from 0:');
    await moreAction(page, 'Mark watched');
    await expect
        .poll(async () => (await rows(request, robin.scope))[0].state.watched)
        .toBe(true);
    await moreAction(page, 'Mark unwatched');
    expect((await rows(request, robin.scope))[0].state.watched).toBe(true);
    await moreAction(page, 'Reset progress');
    await expect
        .poll(async () => (await rows(request, robin.scope))[0].state.resume)
        .toBeNull();
    expect((await rows(request, robin.scope))[0].state.watched).toBe(false);
    expect((await rows(request, taylor.scope))[0].state.watched).toBe(true);
    expect(
        (await rows(request, 'shared'))[0].state.resume.positionSeconds
    ).toBe(4);
    expect(
        commands.every((command) => command.address.scope === robin.scope)
    ).toBe(true);
});

test('offline activity checkpoints persist across restart and only the original verified profile retries them', async ({
    page,
    request,
}) => {
    await connect(page);
    await choose(page, robin);
    await share(page, robin);
    const operations = '**/v1/activity/operations';
    await page.route(operations, (route) => route.abort());
    await playAndSeek(page, 'Resume from 0:08', 13);
    await expect
        .poll(async () =>
            Object.values((await state(page, robin))?.positions ?? {}).some(
                (p) => p.seconds >= 13
            )
        )
        .toBe(true);
    await settings(page);
    await expect(outgoing(page).getByRole('status')).toHaveText(
        'Server unavailable. Saved changes will retry.'
    );
    expect(
        (await rows(request, robin.scope))[0].state.resume.positionSeconds
    ).toBe(8);
    const generation = (await state(page, robin))!.activityReadConsent!
        .generation;
    const database = await page.evaluate(async () =>
        (await indexedDB.databases()).map((d) => d.name)
    );
    expect(
        database.some((name) =>
            name?.includes(JSON.stringify([server, robin.scope, generation]))
        )
    ).toBe(true);
    await page.reload();
    await expect(
        page.getByRole('dialog', { name: "Who's watching?" })
    ).toBeVisible();
    await page.unroute(operations);
    await choose(page, taylor);
    await share(page, taylor);
    await detail(page, 'Watch again');
    await moreAction(page, 'Reset progress');
    await expect
        .poll(async () => (await rows(request, taylor.scope))[0].state.resume)
        .toBeNull();
    expect(
        (await rows(request, robin.scope))[0].state.resume.positionSeconds
    ).toBe(8);
    await choose(page, robin);
    await settings(page);
    await expect(outgoing(page).getByRole('status')).toHaveText(
        'Viewing progress shared'
    );
    await expect
        .poll(async () =>
            Number(
                (await rows(request, robin.scope))[0].state.resume
                    .positionSeconds
            )
        )
        .toBeGreaterThanOrEqual(13);
    expect(
        (await rows(request, 'shared'))[0].state.resume.positionSeconds
    ).toBe(4);
    expect((await state(page, robin))?.activityReadConsent?.generation).toBe(
        generation
    );
});

test('changing sharing consent does not replay the earlier consent outbox or upload the local archive', async ({
    page,
    request,
}) => {
    await connect(page);
    await choose(page, robin);
    await share(page, robin);
    const operations = '**/v1/activity/operations';
    await page.route(operations, (route) => route.abort());
    await playAndSeek(page, 'Resume from 0:08', 14);
    await settings(page);
    await expect(outgoing(page).getByRole('status')).toHaveText(
        'Server unavailable. Saved changes will retry.'
    );
    const old = (await state(page, robin))!.activityReadConsent!.generation;
    await chooseTv(page, 'Viewing progress', 'server');
    await expect
        .poll(async () => (await state(page, robin))?.activityReadConsent?.mode)
        .toBeUndefined();
    await page.unroute(operations);
    await share(page, robin);
    expect(
        (await state(page, robin))?.activityReadConsent?.generation
    ).not.toBe(old);
    expect(
        (await rows(request, robin.scope))[0].state.resume.positionSeconds
    ).toBe(8);
    expect(
        Object.values((await state(page, robin))?.positions ?? {}).some(
            (p) => p.seconds >= 14
        )
    ).toBe(true);
});

test('a server-committed begin reply held during profile switch cannot publish into the next scope', async ({
    page,
    request,
}) => {
    await connect(page);
    await choose(page, robin);
    await share(page, robin);
    const operations = '**/v1/activity/operations';
    let release!: () => void;
    let capture!: () => void;
    let held = false;
    const wait = new Promise<void>((resolve) => {
        release = resolve;
    });
    const started = new Promise<void>((resolve) => {
        capture = resolve;
    });
    const seen: string[] = [];
    await page.route(operations, async (route) => {
        const command = route.request().postDataJSON();
        seen.push(command.address.scope);
        if (
            !held &&
            command.address.scope === robin.scope &&
            command.operation.kind === 'begin'
        ) {
            held = true;
            const response = await route.fetch();
            expect(response.ok()).toBeTruthy();
            capture();
            await wait;
            await route.fulfill({ response }).catch(() => undefined);
        } else await route.fallback();
    });
    await playAndSeek(page, 'Resume from 0:08', 15);
    await started;
    try {
        await choose(page, taylor);
        const count = seen.length;
        await share(page, taylor);
        await detail(page, 'Watch again');
        await moreAction(page, 'Reset progress');
        await expect
            .poll(
                async () => (await rows(request, taylor.scope))[0].state.resume
            )
            .toBeNull();
        expect(seen.slice(count).every((scope) => scope === taylor.scope)).toBe(
            true
        );
        expect(
            (await rows(request, robin.scope))[0].state.resume.positionSeconds
        ).toBe(8);
    } finally {
        release();
    }
    await page.unroute(operations);
    await choose(page, robin);
    await settings(page);
    await expect
        .poll(
            async () =>
                Number(
                    (await rows(request, robin.scope))[0].state.resume
                        .positionSeconds
                ),
            { timeout: 20000 }
        )
        .toBeGreaterThanOrEqual(15);
    expect(
        (await rows(request, 'shared'))[0].state.resume.positionSeconds
    ).toBe(4);
});
// Hold only the synthetic full read so the preview's independent first page is observable.
test('library read rollback waits for full activity without requesting compact pages', async ({
    page,
}) => {
    await page.addInitScript(() =>
        localStorage.setItem(
            'iptvnator.tv.disableLibraryReadOptimizations',
            '1'
        )
    );
    await connect(page);
    await choose(page, robin);
    let previews = 0;
    page.on('request', (request) => {
        if (new URL(request.url()).pathname.endsWith('/resume-preview'))
            previews++;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const full = page.waitForRequest('**/v1/activity/sources/*/items?*');
    await page.route('**/v1/activity/sources/*/items?*', async (route) => {
        await gate;
        await route.continue();
    });
    const row = page
        .locator('.resume-card')
        .filter({ hasText: 'Synthetic remote movie' });
    try {
        await enable(page, robin, false);
        await full;
        await nav(page, 'Home');
        await expect(row).toHaveCount(0);
    } finally {
        release();
    }
    await expect(row).toBeVisible();
    expect(previews).toBe(0);
});

test('selected compact resume arrives before full activity and preserves local state', async ({
    page,
}, testInfo) => {
    await connect(page);
    await choose(page, robin);
    const previewScopes: string[] = [];
    let releaseFull!: () => void;
    const fullGate = new Promise<void>((resolve) => {
        releaseFull = resolve;
    });
    await page.route('**/v1/activity/sources/*/items?*', async (route) => {
        await fullGate;
        await route.continue();
    });
    page.on('response', (response) => {
        const url = new URL(response.url());
        if (response.ok() && url.pathname.endsWith('/resume-preview'))
            previewScopes.push(url.searchParams.get('scope') || 'shared');
    });
    try {
        await enable(page, robin, false);
        await nav(page, 'Home');
        const row = page
            .locator('.resume-card')
            .filter({ hasText: 'Synthetic remote movie' });
        await expect(row).toBeVisible();
        expect(previewScopes).toEqual([robin.scope]);
        expect((await state(page, robin))?.positions).toEqual({});
        expect((await state(page, robin))?.history).toEqual([]);
        await page.screenshot({
            path: testInfo.outputPath('compact-resume-home.png'),
        });
        await cardAction(page, row);
        await expect
            .poll(() =>
                page
                    .locator('video')
                    .evaluate(
                        (video: HTMLVideoElement) =>
                            !video.seeking && video.currentTime >= 8
                    )
            )
            .toBe(true);
        await backFromPlayback(page);
    } finally {
        releaseFull();
    }
    await settings(page);
    await expect(activity(page).getByRole('status')).toHaveText(
        'Server progress received'
    );
});
