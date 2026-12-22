import { test, expect, type Page } from '@playwright/test';
import { tvOrigins } from '../ports';
import { prepareLiveMedia } from './live-media';
import { nav, start, xtream, backend, fillTvField } from './helpers';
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
        page.getByText(
            /Shared favorites are not available for named TV profiles/
        )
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

async function savedNamed(
    page: Page,
    profile: ServerProfile
): Promise<ProfilePersonalState> {
    return page.evaluate(
        (binding) =>
            new Promise((resolve, reject) => {
                const request = indexedDB.open('iptvnator-tv-user-data', 1);
                request.onerror = () => reject(request.error);
                request.onsuccess = () => {
                    const db = request.result;
                    const tx = db.transaction('state');
                    const row = tx.objectStore('state').get(binding);
                    tx.oncomplete = () => {
                        db.close();
                        resolve(row.result?.data);
                    };
                    tx.onabort = () => reject(tx.error);
                };
            }),
        key(profile)
    );
}

test('Back owns a pending picker selection after the focused control is disabled', async ({
    page,
}) => {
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
