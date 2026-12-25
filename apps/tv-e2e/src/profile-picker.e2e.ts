import { test, expect, type Page } from '@playwright/test';
import { tvOrigins } from '../ports';
import { readNamedState } from './profile-picker-storage';
import { prepareLiveMedia } from './live-media';
import { nav, start, xtream, stalker, backend, fillTvField } from './helpers';
import {
    identity,
    initialData,
    type Media,
    type ProfilePersonalState,
    type Progress,
    type Source,
} from '@iptvnator/tv/util';
import {
    profileScope,
    type ServerProfile,
} from '@iptvnator/shared/interfaces/profiles';

const server = tvOrigins.library;
const instanceId = 'synthetic-profile-library';
const token = 'synthetic-tv-profile-token';
const aId = '11111111-2222-4333-8444-555555555555';
const bId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const childId = 'cccccccc-dddd-4eee-8fff-000000000000';
const household: ServerProfile = {
    id: 'default',
    scope: 'shared',
    name: 'Household',
    colour: '#536782',
    kids: false,
    hasPin: false,
    sortOrder: 0,
};
const a: ServerProfile = {
    ...household,
    id: aId,
    scope: profileScope(aId),
    name: 'Robin',
    colour: '#567d65',
    emoji: '⭐',
    hasPin: true,
    sortOrder: 1,
};
const b: ServerProfile = {
    ...household,
    id: bId,
    scope: profileScope(bId),
    name: 'Taylor',
    colour: '#8562a5',
    sortOrder: 2,
};
const child: ServerProfile = {
    ...household,
    id: childId,
    scope: profileScope(childId),
    name: 'Kids',
    kids: true,
    sortOrder: 3,
};
const source: Source = {
    id: 'synthetic-tv-source',
    name: 'Demo source',
    provider: 'xtream',
    url: xtream,
    username: 'user1',
    password: 'pass1',
};
const item = (title: string): Media => ({
    id: identity(source, 'movie', '101'),
    sourceId: source.id,
    providerId: '101',
    kind: 'movie',
    title,
    raw: {},
});
const progress = (title: string, seconds: number): Progress => ({
    item: item(title),
    seconds,
    duration: 100,
    updated: Date.now(),
});
const state = (title: string, seconds: number): ProfilePersonalState => ({
    favorites: [item(title)],
    favoriteScope: 'all',
    favoritesMode: 'local',
    favoritesConsent: '',
    sharedFavorites: {},
    sharedFavoriteContexts: {},
    history: [progress(title, seconds)],
    positions: { [item(title).id]: progress(title, seconds) },
});
const key = (profile: ServerProfile) =>
    JSON.stringify([
        'profile-personal-state',
        server,
        instanceId,
        profile.scope,
    ]);

async function seed(
    page: Page,
    supported = true,
    options: {
        protectedDefault?: boolean;
        enabled?: boolean;
        unavailable?: boolean;
        shared?: boolean;
        stalker?: boolean;
        marketing?: boolean;
    } = {}
) {
    await start(page);
    let profileReads = 0;
    let favoriteCalls = 0;
    let unlockCalls = 0;
    await page.route(server + '/v1/instance', (route) =>
        route.fulfill({
            json: {
                service: 'iptvnator',
                apiVersion: 1,
                storage: 'server',
                instanceId,
                auth: 'token',
                capabilities: supported ? ['profiles-v1'] : [],
            },
        })
    );
    await page.route(server + '/v1/profiles', async (route) => {
        profileReads++;
        if (options.unavailable)
            return route.fulfill({ status: 503, body: 'offline' });
        expect(route.request().headers().authorization).toBe('Bearer ' + token);
        expect(route.request().headers()['x-iptvnator-instance-id']).toBe(
            instanceId
        );
        await route.fulfill({
            json: {
                enabled: options.enabled !== false,
                revision: 1,
                profiles: [
                    { ...household, hasPin: !!options.protectedDefault },
                    a,
                    b,
                    child,
                ],
            },
        });
    });
    await page.route(server + '/v1/profiles/*/unlock', async (route) => {
        unlockCalls++;
        expect(route.request().headers().authorization).toBe('Bearer ' + token);
        const { pin } = route.request().postDataJSON();
        await route.fulfill(
            pin === '1234'
                ? { json: { unlocked: true } }
                : { status: 403, json: { code: 'wrong_pin' } }
        );
    });
    await page.route(server + '/v1/playlists?view=meta', (route) =>
        route.fulfill({
            json: options.shared
                ? [
                      {
                          _id: 'linked-profile-source',
                          title: source.name,
                          importDate: '',
                          lastUsage: '',
                          autoRefresh: false,
                          count: 0,
                          serverUrl: xtream,
                          username: source.username,
                          password: source.password,
                      },
                  ]
                : [],
        })
    );
    await page.route(server + '/v1/favorites/**', (route) => {
        favoriteCalls++;
        return route.fulfill({
            status: 403,
            body: 'unexpected profile favorite request',
        });
    });
    const defaults = {
        ...initialData(),
        ...state('Default private title', 33),
        ...(options.shared
            ? {
                  favoritesMode: 'shared' as const,
                  favoritesConsent: 'default-consent',
                  favoritesDeviceId: 'synthetic-tv',
              }
            : {}),
        sources: [
            options.shared
                ? { ...source, libraryId: 'linked-profile-source' }
                : options.stalker
                  ? {
                        ...source,
                        provider: 'stalker' as const,
                        url: stalker + '/server/load.php',
                        macAddress: '00:1a:79:00:00:03',
                    }
                  : options.marketing
                    ? {
                          ...source,
                          username: 'marketing',
                          password: 'marketing',
                      }
                    : source,
        ],
        activeId: source.id,
        backend,
        library: { url: server, token, instanceId, lastSync: 1, originals: {} },
    };
    await page.evaluate(
        async ({ defaults, records }) => {
            await new Promise<void>((resolve, reject) => {
                const req = indexedDB.open('iptvnator-tv-user-data', 1);
                req.onupgradeneeded = () =>
                    req.result.createObjectStore('state');
                req.onerror = () => reject(req.error);
                req.onsuccess = () => {
                    const db = req.result;
                    const tx = db.transaction('state', 'readwrite');
                    const store = tx.objectStore('state');
                    store.put({ version: 1, data: defaults }, 'user');
                    for (const entry of records)
                        store.put(
                            {
                                version: 1,
                                binding: entry.key,
                                data: entry.data,
                            },
                            entry.key
                        );
                    tx.oncomplete = () => {
                        db.close();
                        resolve();
                    };
                    tx.onabort = () => reject(tx.error);
                };
            });
        },
        {
            defaults,
            records: [
                { key: key(a), data: state('Robin private title', 12) },
                { key: key(b), data: state('Taylor private title', 56) },
            ],
        }
    );
    await page.reload();
    return {
        profileReads: () => profileReads,
        favoriteCalls: () => favoriteCalls,
        unlockCalls: () => unlockCalls,
    };
}

async function picker(page: Page) {
    const dialog = page.getByRole('dialog', { name: "Who's watching?" });
    await expect(dialog).toBeVisible();
    return dialog;
}

test('startup picker verifies PIN, isolates favorite/history titles, and returns to picker on reload', async ({
    page,
}, testInfo) => {
    const stats = await seed(page);
    let dialog = await picker(page);
    await expect(page.getByText('Default private title')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: /Kids/ })).toBeDisabled();
    await page.screenshot({
        path:
            process.env['TV_PROFILE_SCREENSHOT'] ||
            testInfo.outputPath('profile-picker.png'),
    });
    await expect(
        dialog.getByRole('button', { name: /Household/ })
    ).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(dialog.getByRole('button', { name: /Robin/ })).toBeFocused();
    await page.keyboard.press('Enter');
    const pin = dialog.getByLabel('Profile PIN');
    await fillTvField(pin, '9999');
    await dialog.getByRole('button', { name: 'Unlock profile' }).click();
    await expect(dialog.getByRole('alert')).toBeVisible();
    await fillTvField(pin, '1234');
    await dialog.getByRole('button', { name: 'Unlock profile' }).click();
    await expect(dialog).toHaveCount(0);
    await nav(page, 'Favorites');
    await expect(page.getByText('Robin private title').first()).toBeVisible();
    await expect(page.getByText('Default private title')).toHaveCount(0);
    await expect(page.getByText('Taylor private title')).toHaveCount(0);
    await nav(page, 'History');
    await expect(page.getByText('Robin private title').first()).toBeVisible();
    await page.locator('.resume-card').first().click();
    await page.getByRole('button', { name: 'Mark as watched' }).click();
    await expect
        .poll(
            async () =>
                (await savedNamed(page, a)).positions[
                    item('Robin private title').id
                ]?.watched
        )
        .toBe(true);
    await page.getByRole('button', { name: /Switch profile: Robin/ }).click();
    dialog = await picker(page);
    await dialog.getByRole('button', { name: /Taylor/ }).click();
    await expect(dialog).toHaveCount(0);
    await nav(page, 'Favorites');
    await expect(page.getByText('Taylor private title').first()).toBeVisible();
    expect(
        (await savedNamed(page, b)).positions[item('Taylor private title').id]
    ).toMatchObject({ seconds: 56 });
    await expect(page.getByText('Robin private title')).toHaveCount(0);
    await nav(page, 'Settings');
    await page.getByRole('tab', { name: 'Library & sync' }).click();
    await expect(
        page
            .getByRole('region', { name: 'Shared favorites' })
            .getByText('This TV only', { exact: true })
    ).toBeVisible();
    expect(stats.favoriteCalls()).toBe(0);
    await page.reload();
    await picker(page);
    expect(stats.profileReads()).toBeGreaterThan(0);
    expect(stats.unlockCalls()).toBe(2);
});

test('legacy server without profile capability starts Default normally', async ({
    page,
}) => {
    const stats = await seed(page, false);
    await nav(page, 'Favorites');
    await expect(page.getByText('Default private title').first()).toBeVisible();
    await expect(
        page.getByRole('dialog', { name: "Who's watching?" })
    ).toHaveCount(0);
    await expect(
        page.getByRole('button', { name: /Switch profile/ })
    ).toHaveCount(0);
    expect(stats.profileReads()).toBe(0);
});

async function savedNamed(page: Page, profile: ServerProfile) {
    return readNamedState(page, key(profile));
}

test('Back owns a pending picker selection after the focused control is disabled', async ({
    page,
}, testInfo) => {
    await seed(page);
    let dialog = await picker(page);
    await dialog.getByRole('button', { name: /Household/ }).click();
    await expect(dialog).toHaveCount(0);
    await nav(page, 'Favorites');
    await expect(page.getByText('Default private title').first()).toBeVisible();
    await page
        .getByRole('button', { name: /Switch profile: Household/ })
        .click();
    dialog = await picker(page);

    let held = false;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(server + '/v1/profiles/*/unlock', async (route) => {
        held = true;
        await gate;
        try {
            await route.fulfill({ json: { unlocked: true } });
        } catch {
            // Cancellation may already have closed the request.
        }
    });
    try {
        await dialog.getByRole('button', { name: /Robin/ }).click();
        const pin = dialog.getByLabel('Profile PIN');
        await fillTvField(pin, '12345');
        await page.keyboard.press('Backspace');
        await expect(pin).toHaveValue('1234');
        const unlock = dialog.getByRole('button', { name: 'Unlock profile' });
        await unlock.focus();
        await page.keyboard.press('Enter');
        await expect.poll(() => held).toBe(true);
        await expect(unlock).toBeDisabled();
        await expect(pin).toHaveValue('');
        await expect(dialog.locator('.profile-opening')).toBeVisible();
        await expect(
            dialog.locator('.profile-opening').getByText('Opening profile…')
        ).toBeVisible();
        await page.screenshot({
            path: testInfo.outputPath('profile-opening.png'),
        });
        const close = dialog.getByRole('button', { name: 'Close' });
        // Chromium drops focus when a focused button becomes disabled. The
        // pending picker must offer an enabled, remote-accessible cancel target.
        const closeFocused = await close.evaluate(
            (element) => element === document.activeElement
        );
        // Also cover a native blur while the modal stays open.
        await close.evaluate((element: HTMLButtonElement) => element.blur());
        await expect(page.locator('body')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        expect(closeFocused).toBe(true);
        release();
        await expect(
            page.getByText('Default private title').first()
        ).toBeVisible();
        await expect(page.getByText('Robin private title')).toHaveCount(0);
        await page
            .getByRole('button', { name: /Switch profile: Household/ })
            .click();
        dialog = await picker(page);
        await dialog.getByRole('button', { name: /Robin/ }).click();
        await expect(dialog.getByLabel('Profile PIN')).toHaveValue('');
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
    } finally {
        release();
    }
});

test('Back cancels a pending unprotected profile card without navigating the current view', async ({
    page,
}) => {
    await seed(page);
    let dialog = await picker(page);
    await dialog.getByRole('button', { name: /Household/ }).click();
    await expect(dialog).toHaveCount(0);
    await nav(page, 'Favorites');
    // Explicit switching refreshes the list. Hold only selection verification,
    // after the refreshed picker is visible, rather than discovery itself.
    await Promise.all([
        page.waitForResponse(
            (response) => response.url() === server + '/v1/profiles'
        ),
        page.getByRole('button', { name: /Switch profile: Household/ }).click(),
    ]);
    dialog = await picker(page);
    const taylor = dialog.getByRole('button', { name: /Taylor/ });
    await expect(taylor).toBeEnabled();
    let held = false;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(server + '/v1/profiles', async (route) => {
        held = true;
        await gate;
        try {
            await route.fallback();
        } catch {
            // Cancelled selection.
        }
    });
    try {
        await taylor.focus();
        await page.keyboard.press('Enter');
        await expect.poll(() => held).toBe(true);
        await expect(taylor).toBeDisabled();
        await expect(
            dialog.getByRole('button', { name: 'Close' })
        ).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        release();
        await expect(
            page.getByText('Default private title').first()
        ).toBeVisible();
        await expect(page.getByText('Taylor private title')).toHaveCount(0);
        await expect(
            page.getByRole('button', { name: /Switch profile: Household/ })
        ).toBeFocused();
    } finally {
        release();
    }
});

test('cancelled PIN clears on reopening and switching profiles stops confirmed preview playback', async ({
    page,
}) => {
    const stats = await seed(page);
    let dialog = await picker(page);
    await dialog.getByRole('button', { name: /Robin/ }).click();
    await fillTvField(dialog.getByLabel('Profile PIN'), '12');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: 'Choose profile' }).click();
    dialog = await picker(page);
    await dialog.getByRole('button', { name: /Robin/ }).click();
    await expect(dialog.getByLabel('Profile PIN')).toHaveValue('');
    await fillTvField(dialog.getByLabel('Profile PIN'), '1234');
    await dialog.getByRole('button', { name: 'Unlock profile' }).click();
    await expect(dialog).toHaveCount(0);
    const video = await prepareLiveMedia(page);
    await page.locator('.channel').first().click();
    await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeGreaterThan(0.1);
    await page.getByRole('button', { name: /Switch profile: Robin/ }).click();
    dialog = await picker(page);
    await dialog.getByRole('button', { name: /Taylor/ }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('video[src],video source')).toHaveCount(0);
    await nav(page, 'History');
    await expect(page.getByText('Taylor private title').first()).toBeVisible();
    const previous = await savedNamed(page, a);
    expect(previous.history.some((p) => p.item.kind === 'live')).toBeTruthy();
    expect(
        (await savedNamed(page, b)).history.some((p) => p.item.kind === 'live')
    ).toBe(false);
    expect(stats.favoriteCalls()).toBe(0);
});

test('retiring a profile aborts a pending playback resolution before another profile can play it', async ({
    page,
}) => {
    await seed(page);
    const dialog = await picker(page);
    await dialog.getByRole('button', { name: /Robin/ }).click();
    await fillTvField(dialog.getByLabel('Profile PIN'), '1234');
    await dialog.getByRole('button', { name: 'Unlock profile' }).click();
    await expect(dialog).toHaveCount(0);
    let held = 0;
    let release!: () => void;
    const gate = new Promise<void>((done) => {
        release = done;
    });
    await page.route('**/xtream?**', async (route) => {
        if (
            new URL(route.request().url()).searchParams.get('action') !==
            'get_vod_info'
        )
            return route.fallback();
        held++;
        await gate;
        try {
            await route.fallback();
        } catch {
            /* retired view */
        }
    });
    try {
        await nav(page, 'History');
        await page.locator('.resume-card').first().click();
        await page
            .getByRole('dialog')
            .getByRole('button', { name: 'Resume', exact: true })
            .click();
        await expect.poll(() => held).toBeGreaterThan(0);
        await page
            .getByRole('button', { name: /Switch profile: Robin/ })
            .click();
        await (
            await picker(page)
        )
            .getByRole('button', { name: /Taylor/ })
            .click();
        await expect(
            page.getByRole('dialog', { name: "Who's watching?" })
        ).toHaveCount(0);
        release();
        await expect(page.locator('video[src],video source')).toHaveCount(0);
        await nav(page, 'History');
        await expect(
            page.getByText('Taylor private title').first()
        ).toBeVisible();
        expect(
            (await savedNamed(page, b)).positions[
                item('Taylor private title').id
            ]?.seconds
        ).toBe(56);
    } finally {
        release();
    }
});

test('protected Default requires verified PIN at startup and after a named session', async ({
    page,
}) => {
    await seed(page, true, { protectedDefault: true });
    let dialog = await picker(page);
    await expect(page.getByText('Default private title')).toHaveCount(0);
    await dialog.getByRole('button', { name: /Household/ }).click();
    await fillTvField(dialog.getByLabel('Profile PIN'), '9999');
    await dialog.getByRole('button', { name: 'Unlock profile' }).click();
    await expect(dialog.getByRole('alert')).toBeVisible();
    await fillTvField(dialog.getByLabel('Profile PIN'), '1234');
    await dialog.getByRole('button', { name: 'Unlock profile' }).click();
    await expect(dialog).toHaveCount(0);
    await nav(page, 'Favorites');
    await expect(page.getByText('Default private title').first()).toBeVisible();
    await page
        .getByRole('button', { name: /Switch profile: Household/ })
        .click();
    dialog = await picker(page);
    await dialog.getByRole('button', { name: /Taylor/ }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: /Switch profile: Taylor/ }).click();
    dialog = await picker(page);
    await dialog.getByRole('button', { name: /Household/ }).click();
    await expect(dialog.getByLabel('Profile PIN')).toBeVisible();
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(
        page.getByRole('button', { name: /Switch profile: Taylor/ })
    ).toBeVisible();
    await nav(page, 'Favorites');
    await expect(page.getByText('Taylor private title').first()).toBeVisible();
    await expect(page.getByText('Default private title')).toHaveCount(0);
});

for (const [label, options] of [
    ['disabled', { enabled: false }],
    ['unavailable', { unavailable: true }],
] as const)
    test(`${label} profile service retains normal Default startup`, async ({
        page,
    }) => {
        await seed(page, true, options);
        await nav(page, 'Favorites');
        await expect(
            page.getByText('Default private title').first()
        ).toBeVisible();
        await expect(
            page.getByRole('dialog', { name: "Who's watching?" })
        ).toHaveCount(0);
        await expect(
            page.getByRole('button', { name: /Switch profile/ })
        ).toHaveCount(0);
    });

test('unavailable profile discovery during explicit switch keeps the verified current named owner', async ({
    page,
}) => {
    await seed(page);
    await (await picker(page)).getByRole('button', { name: /Taylor/ }).click();
    await expect(
        page.getByRole('dialog', { name: "Who's watching?" })
    ).toHaveCount(0);
    await page.route(server + '/v1/profiles', (route) =>
        route.fulfill({ status: 503, body: 'offline' })
    );
    await page.getByRole('button', { name: /Switch profile: Taylor/ }).click();
    const dialog = await picker(page);
    await expect(
        dialog.getByText('Server profiles are unavailable.')
    ).toBeVisible();
    await expect(dialog.getByRole('button', { name: /Household/ })).toHaveCount(
        0
    );
    await dialog.getByRole('button', { name: 'Close' }).click();
    await nav(page, 'Favorites');
    await expect(page.getByText('Taylor private title').first()).toBeVisible();
    await expect(page.getByText('Default private title')).toHaveCount(0);
});

test('pending Default favorite sync is retired on named activation without any named requests', async ({
    page,
}) => {
    await seed(page, true, { shared: true });
    let calls = 0,
        settled = 0;
    let release!: () => void;
    const gate = new Promise<void>((done) => {
        release = done;
    });
    await page.route(server + '/v1/favorites/**', async (route) => {
        calls++;
        await gate;
        try {
            await route.fulfill({
                json: {
                    sourceId: 'linked-profile-source',
                    sourceIncarnation: 'synthetic-incarnation',
                    provider: 'xtream',
                },
            });
        } catch {
            /* old scope was cancelled */
        } finally {
            settled++;
        }
    });
    try {
        await (
            await picker(page)
        )
            .getByRole('button', { name: /Household/ })
            .click();
        await expect.poll(() => calls).toBeGreaterThan(0);
        const before = calls;
        await page
            .getByRole('button', { name: /Switch profile: Household/ })
            .click();
        await (
            await picker(page)
        )
            .getByRole('button', { name: /Taylor/ })
            .click();
        await expect(
            page.getByRole('dialog', { name: "Who's watching?" })
        ).toHaveCount(0);
        release();
        await expect.poll(() => settled).toBeGreaterThanOrEqual(before);
        await nav(page, 'Favorites');
        await expect(
            page.getByText('Taylor private title').first()
        ).toBeVisible();
        expect(calls).toBe(before);
    } finally {
        release();
    }
});

test('previously verified protected Default stays hidden during offline restart', async ({
    page,
}) => {
    await seed(page, true, { protectedDefault: true });
    await (await picker(page)).getByRole('button', { name: /Taylor/ }).click();
    await expect(
        page.getByRole('dialog', { name: "Who's watching?" })
    ).toHaveCount(0);
    await page.route(server + '/v1/profiles', (route) =>
        route.fulfill({ status: 503, body: 'offline' })
    );
    await page.reload();
    const dialog = await picker(page);
    await expect(
        dialog.getByText('Server profiles are unavailable.')
    ).toBeVisible();
    await expect(page.getByText('Default private title')).toHaveCount(0);
    await expect(
        page.getByRole('navigation', { name: 'Main navigation' })
    ).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(
        page.getByRole('button', { name: 'Choose profile' })
    ).toBeVisible();
    await expect(page.getByText('Default private title')).toHaveCount(0);
    const hints = await page.evaluate(() =>
        Object.keys(localStorage).filter((key) =>
            key.includes('tv-default-pin-required')
        )
    );
    expect(hints).toHaveLength(1);
    expect(hints[0]).not.toContain(token);
});

test('failed final checkpoint keeps the named owner and retry controls before a successful profile switch', async ({
    page,
}, testInfo) => {
    await seed(page);
    let dialog = await picker(page);
    await dialog.getByRole('button', { name: /Robin/ }).click();
    await fillTvField(dialog.getByLabel('Profile PIN'), '1234');
    await dialog.getByRole('button', { name: 'Unlock profile' }).click();
    await expect(dialog).toHaveCount(0);
    const video = await prepareLiveMedia(page);
    await page.locator('.channel').first().click();
    await expect
        .poll(async () =>
            (await savedNamed(page, a)).history.some(
                (p) => p.item.kind === 'live'
            )
        )
        .toBe(true);
    const before = await savedNamed(page, a);
    const live = before.history.find((p) => p.item.kind === 'live');
    if (!live) throw new Error('Expected a confirmed live checkpoint.');
    const other = await savedNamed(page, b);
    await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeGreaterThan(live.seconds + 0.2);
    // Fail only this named scope's playback record, not catalog or other profile storage.
    await page.evaluate((binding) => {
        const put = IDBObjectStore.prototype.put;
        const failure = {
            last: undefined as Progress | undefined,
            restore() {
                IDBObjectStore.prototype.put = put;
            },
        };
        Object.assign(window, { profileCheckpointFailure: failure });
        IDBObjectStore.prototype.put = function (value, key) {
            if (key === binding) {
                const progress = (
                    value.data as ProfilePersonalState
                ).history.find((p) => p.item.kind === 'live');
                if (progress) {
                    failure.last = progress;
                    throw new DOMException(
                        'Synthetic disk failure',
                        'QuotaExceededError'
                    );
                }
            }
            return put.call(this, value, key);
        };
    }, key(a));
    await page.getByRole('button', { name: /Switch profile: Robin/ }).click();
    dialog = await picker(page);
    await dialog.getByRole('button', { name: /Taylor/ }).click();
    await expect(dialog.getByRole('alert')).toContainText(
        'Viewing progress could not be saved. Free TV storage and retry before switching profiles.'
    );
    await page.screenshot({
        path: testInfo.outputPath('profile-checkpoint-refused.png'),
    });
    // A second selection still cannot change the owner when the player is stopped.
    await dialog.getByRole('button', { name: /Taylor/ }).click();
    await expect(dialog.getByRole('alert')).toContainText(
        'Viewing progress could not be saved'
    );
    expect((await savedNamed(page, a)).positions).toEqual(before.positions);
    expect(await savedNamed(page, b)).toEqual(other);
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(
        page.getByRole('button', { name: /Switch profile: Robin/ })
    ).toBeVisible();
    const final = await page.evaluate(() => {
        const failure = (
            window as unknown as {
                profileCheckpointFailure: { last?: Progress; restore(): void };
            }
        ).profileCheckpointFailure;
        failure.restore();
        return failure.last;
    });
    expect(final?.item.id).toBe(live.item.id);
    expect(final?.seconds).toBeGreaterThan(live.seconds);
    await page.getByRole('button', { name: 'Retry saving progress' }).click();
    await expect
        .poll(
            async () =>
                (await savedNamed(page, a)).positions[live.item.id]?.seconds
        )
        .toBe(final?.seconds);
    await page.getByRole('button', { name: /Switch profile: Robin/ }).click();
    dialog = await picker(page);
    await dialog.getByRole('button', { name: /Taylor/ }).click();
    await expect(dialog).toHaveCount(0);
    await expect(
        page.getByRole('button', { name: /Switch profile: Taylor/ })
    ).toBeVisible();
    await expect(page.locator('video[src],video source')).toHaveCount(0);
    expect((await savedNamed(page, a)).positions[live.item.id]).toEqual(final);
    expect(await savedNamed(page, b)).toEqual(other);
});

for (const barrier of ['checkpoint', 'target-read'] as const) {
    test(`profile switch fences a late stream resolution while ${barrier} is pending`, async ({
        page,
    }) => {
        await seed(page, true, { stalker: true });
        let dialog = await picker(page);
        await dialog.getByRole('button', { name: /Robin/ }).click();
        await fillTvField(dialog.getByLabel('Profile PIN'), '1234');
        await dialog.getByRole('button', { name: 'Unlock profile' }).click();
        await expect(dialog).toHaveCount(0);
        const video = await prepareLiveMedia(page);
        await page.locator('.channel').first().click();
        await expect
            .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
            .toBeGreaterThan(0.1);
        await expect
            .poll(async () =>
                (await savedNamed(page, a)).history.some(
                    (p) => p.item.kind === 'live'
                )
            )
            .toBe(true);
        const old = (await savedNamed(page, a)).history.find(
            (p) => p.item.kind === 'live'
        );
        if (!old) throw new Error('Missing initial confirmed channel');
        const target = await savedNamed(page, b);
        let releaseLink: () => void = () => undefined;
        const link = new Promise<void>((done) => {
            releaseLink = done;
        });
        await page.route(`${backend}/stalker?**`, async (route) => {
            if (
                new URL(route.request().url()).searchParams.get('action') !==
                'create_link'
            )
                return route.fallback();
            await link;
            await route.fallback();
        });
        // Transport deliberately ignores the AbortSignal, like a legacy request
        // that cannot be stopped; its actual JSON reply still reaches the resolver.
        await page.evaluate(
            ({ barrier, binding }) => {
                const state = {
                    held: false,
                    requested: false,
                    aborted: false,
                    received: false,
                    release: (): void => undefined,
                };
                Object.assign(window, { lateProfilePlayback: state });
                const fetchOriginal = window.fetch.bind(window);
                window.fetch = async (input, init) => {
                    if (
                        new URL(String(input), location.href).searchParams.get(
                            'action'
                        ) !== 'create_link'
                    )
                        return fetchOriginal(input, init);
                    state.requested = true;
                    init?.signal?.addEventListener('abort', () => {
                        state.aborted = true;
                    });
                    const response = await fetchOriginal(input, {
                        ...init,
                        signal: new AbortController().signal,
                    });
                    const json = response.json.bind(response);
                    response.json = async () => {
                        const value = await json();
                        state.received = true;
                        return value;
                    };
                    return response;
                };
                const assign = Object.getOwnPropertyDescriptor(
                    IDBTransaction.prototype,
                    'oncomplete'
                )?.set;
                if (!assign)
                    throw new Error('Cannot hold native IDB notification');
                const hold = (tx: IDBTransaction) => {
                    Object.defineProperty(tx, 'oncomplete', {
                        configurable: true,
                        set(callback: (event: Event) => void) {
                            assign.call(this, (event: Event) => {
                                state.held = true;
                                state.release = () => {
                                    state.release = () => undefined;
                                    callback.call(this, event);
                                };
                            });
                        },
                    });
                };
                const get = IDBObjectStore.prototype.get;
                IDBObjectStore.prototype.get = function (key) {
                    if (
                        key === binding &&
                        this.transaction.mode ===
                            (barrier === 'checkpoint'
                                ? 'readwrite'
                                : 'readonly')
                    ) {
                        IDBObjectStore.prototype.get = get;
                        hold(this.transaction);
                    }
                    return get.call(this, key);
                };
            },
            { barrier, binding: barrier === 'checkpoint' ? key(a) : key(b) }
        );
        try {
            await page.locator('.channel').nth(1).click();
            const flags = () =>
                page.evaluate(
                    () =>
                        (
                            window as unknown as {
                                lateProfilePlayback: {
                                    held: boolean;
                                    requested: boolean;
                                    aborted: boolean;
                                    received: boolean;
                                };
                            }
                        ).lateProfilePlayback
                );
            await expect.poll(async () => (await flags()).requested).toBe(true);
            await page
                .getByRole('button', { name: /Switch profile: Robin/ })
                .click();
            dialog = await picker(page);
            await dialog.getByRole('button', { name: /Taylor/ }).click();
            await expect.poll(async () => (await flags()).held).toBe(true);
            await expect(page.locator('video[src],video source')).toHaveCount(
                0
            );
            releaseLink();
            await expect.poll(async () => (await flags()).received).toBe(true);
            // Give the provider's completed promise and native player the next
            // rendering opportunity while the selected profile is still held.
            await page.evaluate(
                () =>
                    new Promise<void>((resolve) =>
                        requestAnimationFrame(() =>
                            requestAnimationFrame(() => resolve())
                        )
                    )
            );
            expect(await page.locator('video[src],video source').count()).toBe(
                0
            );
            expect((await flags()).aborted).toBe(true);
            if (barrier === 'checkpoint') {
                await dialog.getByRole('button', { name: 'Close' }).click();
                await expect(dialog).toHaveCount(0);
            }
            await page.evaluate(() =>
                (
                    window as unknown as {
                        lateProfilePlayback: { release(): void };
                    }
                ).lateProfilePlayback.release()
            );
            await expect(page.locator('video[src],video source')).toHaveCount(
                0
            );
            if (barrier === 'checkpoint') {
                await expect(
                    page.getByRole('button', { name: /Switch profile: Robin/ })
                ).toBeVisible();
                // Cancelling a switch permits an explicit new playback, not the
                // stale request, after the held final save has settled.
                await page.locator('.channel').nth(1).click();
                await expect
                    .poll(() =>
                        video.evaluate((v: HTMLVideoElement) => v.currentTime)
                    )
                    .toBeGreaterThan(0.1);
                await expect
                    .poll(
                        async () =>
                            (await savedNamed(page, a)).history.filter(
                                (p) => p.item.kind === 'live'
                            ).length
                    )
                    .toBe(2);
                await page
                    .getByRole('button', { name: /Switch profile: Robin/ })
                    .click();
                await (
                    await picker(page)
                )
                    .getByRole('button', { name: /Taylor/ })
                    .click();
            }
            await expect(dialog).toHaveCount(0);
            await expect(
                page.getByRole('button', { name: /Switch profile: Taylor/ })
            ).toBeVisible();
            expect(await savedNamed(page, b)).toEqual(target);
            expect(
                (await savedNamed(page, a)).positions[old.item.id]
            ).toBeDefined();
            expect(
                (await savedNamed(page, a)).history.filter(
                    (p) => p.item.kind === 'live'
                )
            ).toHaveLength(barrier === 'checkpoint' ? 2 : 1);
        } finally {
            releaseLink();
            await page.evaluate(() =>
                (
                    window as unknown as {
                        lateProfilePlayback?: { release(): void };
                    }
                ).lateProfilePlayback?.release()
            );
        }
    });
}

test('verified disabled profiles return a named viewer to Default; outage does not bypass protected Default', async ({
    page,
}) => {
    const policy = {
        enabled: true,
        protectedDefault: true,
        unavailable: false,
    };
    await seed(page, true, policy);
    await (await picker(page)).getByRole('button', { name: /Taylor/ }).click();
    await expect(
        page.getByRole('button', { name: /Switch profile: Taylor/ })
    ).toBeVisible();
    const before = await savedNamed(page, b);
    policy.unavailable = true;
    await page.getByRole('button', { name: /Switch profile: Taylor/ }).click();
    const dialog = await picker(page);
    await expect(
        dialog.getByRole('button', { name: 'Retry server profiles' })
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(
        page.getByRole('button', { name: /Switch profile: Taylor/ })
    ).toBeVisible();
    await nav(page, 'Favorites');
    await expect(page.getByText('Taylor private title').first()).toBeVisible();
    await expect(page.getByText('Default private title')).toHaveCount(0);
    policy.unavailable = false;
    // A verified disabled household no longer applies the profile PIN policy.
    policy.enabled = false;
    await page.getByRole('button', { name: /Switch profile: Taylor/ }).click();
    await expect(dialog).toHaveCount(0);
    await nav(page, 'Favorites');
    await expect(page.getByText('Default private title').first()).toBeVisible();
    await expect(page.getByText('Taylor private title')).toHaveCount(0);
    expect(await savedNamed(page, b)).toEqual(before);
    await nav(page, 'Settings');
    await page.getByRole('tab', { name: 'Library & sync' }).click();
    await expect(
        page.getByRole('button', { name: 'Disconnect library' })
    ).toBeVisible();
});

test('compact profile rail screenshot', async ({ page }, testInfo) => {
    await seed(page, true, { marketing: true });
    const dialog = await picker(page);
    await dialog.getByRole('button', { name: /Household/ }).click();
    await expect(dialog).toHaveCount(0);
    await nav(page, 'Movies');
    const poster = page.locator('.poster-card').first();
    await expect(poster).toBeVisible();
    await expect
        .poll(() =>
            poster
                .locator('img')
                .evaluate((img: HTMLImageElement) => img.naturalWidth)
        )
        .toBeGreaterThan(0);
    await page.keyboard.press('ArrowDown');
    await page.locator('[data-focus="nav:home"]').focus();
    await expect(page.locator('[data-focus="nav:home"] .nav-label')).toHaveCSS(
        'opacity',
        '1'
    );
    await page.screenshot({
        path:
            process.env['TV_RAIL_SCREENSHOT'] ||
            testInfo.outputPath('rail.png'),
    });
    await poster.focus();
    await expect(page.locator('[data-focus="nav:home"] .nav-label')).toHaveCSS(
        'opacity',
        '0'
    );
    await page.screenshot({
        path:
            process.env['TV_RAIL_COLLAPSED_SCREENSHOT'] ||
            testInfo.outputPath('rail-collapsed.png'),
    });
});

for (const viewport of [
    { width: 1920, height: 1080, rail: 88, expanded: 200 },
    { width: 800, height: 720, rail: 64, expanded: 176 },
]) {
    test(
        'compact profile rail remote and pointer at ' + viewport.width,
        async ({ page }) => {
            await page.setViewportSize({
                width: viewport.width,
                height: viewport.height,
            });
            await seed(page, true, { marketing: true });
            let dialog = await picker(page);
            await dialog.getByRole('button', { name: /Household/ }).click();
            await expect(dialog).toHaveCount(0);
            await nav(page, 'Movies');

            const rail = page.locator('aside');
            const home = page.locator('[data-focus="nav:home"]');
            const profile = page.getByRole('button', {
                name: 'Switch profile: Household',
            });
            const poster = page.locator('.poster-card').first();
            await expect(poster).toBeVisible();
            await expect(profile.locator('.nav-label')).toHaveText('Household');
            await expect(profile.locator('.nav-profile-avatar')).toHaveText(
                'H'
            );
            const profileBox = await profile.boundingBox();
            const homeBox = await home.boundingBox();
            if (!profileBox || !homeBox)
                throw new Error('Missing rail entries');
            expect(profileBox.y).toBeLessThan(homeBox.y);
            await poster.focus();
            await page.keyboard.press('ArrowLeft');
            await expect(home).toBeFocused();
            await expect(profile.locator('.nav-label')).toHaveCSS(
                'opacity',
                '1'
            );
            await expect(rail).toHaveCSS('width', viewport.rail + 'px');
            await page.keyboard.press('ArrowUp');
            await expect(profile).toBeFocused();
            await page.keyboard.press('ArrowDown');
            await expect(home).toBeFocused();
            await page.keyboard.press('ArrowUp');
            await page.keyboard.press('Enter');
            dialog = await picker(page);
            await dialog.getByRole('button', { name: /Taylor/ }).click();
            await expect(dialog).toHaveCount(0);
            const switched = page.getByRole('button', {
                name: 'Switch profile: Taylor',
            });
            await expect(switched.locator('.nav-profile-avatar')).toHaveText(
                'T'
            );

            const content = await page.locator('main').boundingBox();
            await page.mouse.move(3, 3);
            await expect(rail).toHaveCSS('width', viewport.expanded + 'px');
            await expect(switched.locator('.nav-label')).toHaveCSS(
                'opacity',
                '1'
            );
            expect(await page.locator('main').boundingBox()).toEqual(content);
            await page.mouse.move(viewport.expanded + 25, 15);
            await expect(rail).toHaveCSS('width', viewport.rail + 'px');
            await expect(switched.locator('.nav-label')).toHaveCSS(
                'opacity',
                '0'
            );
            await page.mouse.move(3, 3);
            await expect(rail).toHaveCSS('width', viewport.expanded + 'px');
            await switched.click({ position: { x: 90, y: 25 } });
            await picker(page);
        }
    );
}

for (const viewport of [
    { width: 1920, height: 1080 },
    { width: 1280, height: 720 },
]) {
    test(
        'minimal full-screen profile chooser and PIN at ' + viewport.width,
        async ({ page }, testInfo) => {
            await page.setViewportSize(viewport);
            const stats = await seed(page);
            const dialog = await picker(page);
            const cards = dialog.locator('.profile-card');
            await expect(cards).toHaveCount(4);
            await expect(cards.locator('small, .profile-lock')).toHaveCount(0);
            await expect(
                dialog.getByText(
                    'Viewing history and favorites stay separate on this TV.'
                )
            ).toHaveCount(0);
            await expect(cards.nth(0)).toBeFocused();
            const boxes = await Promise.all(
                [0, 1, 2, 3].map((index) => cards.nth(index).boundingBox())
            );
            if (boxes.some((box) => !box))
                throw new Error('Missing profile card bounds');
            const [first, second, third, fourth] = boxes.map((box) => box!);
            expect(
                Math.max(first.y, second.y, third.y, fourth.y) -
                    Math.min(first.y, second.y, third.y, fourth.y)
            ).toBeLessThan(2);
            expect(
                Math.abs(
                    (first.x + fourth.x + fourth.width) / 2 - viewport.width / 2
                )
            ).toBeLessThan(2);
            expect(first.x).toBeGreaterThan(0);
            expect(fourth.x + fourth.width).toBeLessThan(viewport.width);
            await expect(
                dialog.getByRole('button', { name: /Kids/ })
            ).toBeDisabled();
            await page.screenshot({
                path: testInfo.outputPath(
                    'minimal-profile-' + viewport.width + '.png'
                ),
            });
            const reads = stats.profileReads();
            await page.keyboard.press('ArrowRight');
            await expect(cards.nth(1)).toBeFocused();
            await page.keyboard.press('ArrowRight');
            await expect(cards.nth(2)).toBeFocused();
            await page.keyboard.press('ArrowLeft');
            await expect(cards.nth(1)).toBeFocused();
            expect(stats.unlockCalls()).toBe(0);
            expect(stats.profileReads()).toBe(reads);
            await page.keyboard.press('Enter');
            const pin = dialog.getByLabel('Profile PIN');
            await expect(pin).toBeFocused();
            await expect(
                dialog.getByText('Robin', { exact: true })
            ).toBeVisible();
            await expect(
                dialog.getByRole('button', { name: 'Unlock profile' })
            ).toBeDisabled();
            await page.screenshot({
                path: testInfo.outputPath(
                    'minimal-pin-' + viewport.width + '.png'
                ),
            });
            await fillTvField(pin, '12');
            await dialog
                .getByRole('button', { name: 'Choose another profile' })
                .click();
            await expect(cards.nth(0)).toBeFocused();
            await page.keyboard.press('ArrowRight');
            await page.keyboard.press('Enter');
            await expect(dialog.getByLabel('Profile PIN')).toHaveValue('');
            expect(stats.unlockCalls()).toBe(0);
            await page.keyboard.press('Escape');
            await expect(dialog).toHaveCount(0);
        }
    );
}
