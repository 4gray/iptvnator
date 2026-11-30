import { test, expect } from '@playwright/test';
import {
    fillTvField,
    chooseTv,
    addSource,
    backend,
    nav,
    stalker,
    start,
    xtream,
} from './helpers';
import { m3uFavoriteReference } from '@iptvnator/shared/interfaces/favorites-sync';
import {
    connect,
    headers,
    libraryDocument,
    put,
    server,
    snapshot,
} from './library-fixtures';

test.beforeEach(async ({ request }) => {
    expect(
        (await request.delete(`${server}/v1/playlists`, { headers })).ok()
    ).toBeTruthy();
});
for (const reused of [false, true])
    test(
        reused
            ? 'a TV-only Xtream favorite remains removable when the server keeps a different title'
            : 'a TV-only favorite on a linked source can be removed when server access is denied',
        async ({ page, request }) => {
            await put(request, 'local-favorites', {
                serverUrl: xtream,
                username: 'user1',
                password: 'pass1',
            });
            await start(page);
            let replaced = false;
            if (reused) {
                await page.route('**/xtream?*', (route) => {
                    const action = new URL(
                        route.request().url()
                    ).searchParams.get('action');
                    if (action === 'get_vod_streams')
                        return route.fulfill({
                            json: {
                                payload: [
                                    {
                                        stream_id: 42,
                                        name: 'Synthetic local film',
                                        tmdb_id: 100,
                                        container_extension: 'mp4',
                                    },
                                ],
                            },
                        });
                    if (action === 'get_vod_info')
                        return route.fulfill({
                            json: {
                                payload: {
                                    info: replaced
                                        ? {
                                              name: 'Synthetic server film',
                                              tmdb_id: 200,
                                          }
                                        : {
                                              name: 'Synthetic local film',
                                              tmdb_id: 100,
                                          },
                                    movie_data: { stream_id: 42 },
                                },
                            },
                        });
                    return route.continue();
                });
                const { instanceId } = await (
                    await request.get(`${server}/v1/instance`)
                ).json();
                const favoriteHeaders = {
                    ...headers,
                    'x-iptvnator-instance-id': instanceId,
                };
                const context = await (
                    await request.get(
                        `${server}/v1/favorites/sources/local-favorites`,
                        { headers: favoriteHeaders }
                    )
                ).json();
                const seeded = await request.post(
                    `${server}/v1/favorites/operations`,
                    {
                        headers: favoriteHeaders,
                        data: {
                            address: {
                                instanceId,
                                scope: 'shared',
                                sourceId: 'local-favorites',
                                sourceIncarnation: context.sourceIncarnation,
                                content: {
                                    provider: 'xtream',
                                    kind: 'movie',
                                    id: '42',
                                },
                            },
                            operation: {
                                operationId: `synthetic-unavailable-${context.sourceIncarnation}`,
                                deviceId: 'synthetic-web-device',
                                expectedRevision: 0,
                                member: true,
                                snapshot: {
                                    title: 'Synthetic server film',
                                    tmdbId: '200',
                                },
                            },
                        },
                    }
                );
                expect(seeded.ok()).toBeTruthy();
            }
            await addSource(page, 'xtream');
            await nav(page, 'Movies');
            await page.locator('.poster-card').first().click();
            await page
                .getByRole('button', { name: '♡ Add to favorites' })
                .click();
            await expect
                .poll(async () => (await snapshot(page)).favorites.length)
                .toBe(1);
            if (reused)
                expect((await snapshot(page)).favorites[0]).toMatchObject({
                    providerId: '42',
                    title: 'Synthetic local film',
                    raw: { tmdb_id: 100 },
                });

            const pane = await connect(page);
            await chooseTv(page, 'Favorites', 'shared');
            await page
                .getByRole('button', { name: 'Enable without uploading' })
                .click();
            await expect(
                pane
                    .getByRole('region', { name: 'Shared favorites' })
                    .getByRole('status')
            ).toContainText('Synced');
            await nav(page, 'Favorites');
            const cards = page.locator('.poster-card');
            if (reused)
                await expect(
                    cards.filter({ hasText: 'Synthetic server film' })
                ).toBeVisible();
            replaced = true;
            const detail = reused
                ? page.waitForResponse(
                      (response) =>
                          new URL(response.url()).searchParams.get('action') ===
                          'get_vod_info'
                  )
                : undefined;
            await (
                reused
                    ? cards.filter({ hasText: 'Synthetic local film' })
                    : cards.first()
            ).click();
            if (detail) {
                await detail;
                await expect(
                    page.getByRole('heading', { name: 'Synthetic local film' })
                ).toBeVisible();
            }
            let requests = 0;
            await page.route(`${server}/v1/favorites/**`, (route) => {
                requests++;
                return route.fulfill({
                    status: 401,
                    json: { code: 'access_denied' },
                });
            });
            await page.getByRole('button', { name: '♥ Saved' }).click();
            await expect(
                page.getByRole('button', { name: '♡ Add to favorites' })
            ).toBeVisible();
            const saved = await snapshot(page);
            expect(saved.favorites).toEqual([]);
            const records = Object.values(saved.sharedFavorites);
            expect(records.map(({ record }) => record.state.member)).toEqual(
                reused ? [true] : []
            );
            expect(records.every(({ record }) => !record.pending.length)).toBe(
                true
            );
            expect(requests).toBe(0);
        }
    );
test('Home opens after a local favorite is uploaded', async ({
    page,
    request,
}) => {
    await put(request, 'home-upload', {
        serverUrl: xtream,
        username: 'user1',
        password: 'pass1',
    });
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await page.getByRole('button', { name: '♡ Add to favorites' }).click();
    await expect
        .poll(async () => (await snapshot(page)).favorites.length)
        .toBe(1);
    const title = (await snapshot(page)).favorites[0].title;
    const pane = await connect(page);
    await chooseTv(page, 'Favorites', 'shared');
    await page.getByRole('button', { name: 'Upload TV favorites' }).click();
    const sharing = pane.getByRole('region', { name: 'Shared favorites' });
    await expect(sharing.getByRole('status')).toHaveText('Synced');
    await nav(page, 'Home');
    await expect(page.locator('.hero')).toContainText(title);
    await expect(
        page.getByRole('heading', { name: 'Saved films' })
    ).toBeVisible();
});

test('upload skips a TV-only favorite removed while the server list is loading', async ({
    page,
    request,
}) => {
    const source = 'upload-fixture';
    await put(request, source, {
        serverUrl: xtream,
        username: 'user1',
        password: 'pass1',
    });
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await page.getByRole('button', { name: '♡ Add to favorites' }).click();
    await expect
        .poll(async () => (await snapshot(page)).favorites.length)
        .toBe(1);

    const pane = await connect(page);
    await chooseTv(page, 'Favorites', 'shared');
    await page
        .getByRole('button', { name: 'Enable without uploading' })
        .click();
    const sharing = pane.getByRole('region', { name: 'Shared favorites' });
    await expect(sharing.getByRole('status')).toHaveText('Synced');
    const listUrl = `**/v1/favorites/sources/${source}/items`;
    let resume!: () => void;
    const paused = new Promise<void>((resolve) => {
        resume = resolve;
    });
    await page.route(listUrl, async (route) => {
        await paused;
        await route.continue();
    });
    try {
        const requested = page.waitForRequest(listUrl);
        await sharing
            .getByRole('button', { name: 'Upload TV favorites' })
            .click();
        await requested;
        await nav(page, 'Favorites');
        await page.locator('.poster-card').first().click();
        await page.getByRole('button', { name: '♥ Saved' }).click();
        await expect
            .poll(async () => (await snapshot(page)).favorites.length)
            .toBe(0);
    } finally {
        resume();
    }
    await nav(page, 'Settings');
    await page.getByRole('tab', { name: 'Library & sync' }).click();
    await expect(sharing.getByRole('status')).toHaveText('Synced');
    expect((await snapshot(page)).sharedFavorites).toEqual({});
});
test('TV shared favorites receive and write membership, then disconnect to the local archive', async ({
    page,
    request,
}) => {
    const sourceId = 'favorites-fixture';
    await put(request, sourceId, {
        serverUrl: xtream,
        username: 'user1',
        password: 'pass1',
    });
    const info = await (await request.get(`${server}/v1/instance`)).json();
    const favoriteHeaders = {
        ...headers,
        'x-iptvnator-instance-id': info.instanceId,
    };
    const sourceContext = await (
        await request.get(`${server}/v1/favorites/sources/${sourceId}`, {
            headers: favoriteHeaders,
        })
    ).json();
    const address = {
        scope: 'shared',
        instanceId: info.instanceId,
        sourceId,
        sourceIncarnation: sourceContext.sourceIncarnation,
        content: { provider: 'xtream', kind: 'movie', id: '1' },
    };
    const seeded = await request.post(`${server}/v1/favorites/operations`, {
        headers: favoriteHeaders,
        data: {
            address,
            operation: {
                operationId: `synthetic-add-${address.sourceIncarnation}`,
                deviceId: 'synthetic-web-device',
                expectedRevision: 0,
                member: true,
                snapshot: { title: 'Synthetic Shared Movie' },
            },
        },
    });
    expect(seeded.ok()).toBeTruthy();

    await start(page);
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    const pane = await connect(page);
    await chooseTv(page, 'Favorites', 'shared');
    const sharing = pane.getByRole('region', { name: 'Shared favorites' });
    await expect(sharing.getByRole('status')).toHaveText('Synced');
    await nav(page, 'Favorites');
    const shared = page
        .locator('.poster-card')
        .filter({ hasText: 'Synthetic Shared Movie' });
    await expect(shared).toBeVisible();
    await shared.click();
    const saved = page.getByRole('button', { name: '♥ Saved', exact: true });
    const contextUrl = `**/v1/favorites/sources/${sourceId}`;
    await page.route(contextUrl, (route) =>
        route.fulfill({ status: 401, body: '{}' })
    );
    await saved.click();
    const retry = page.getByRole('button', {
        name: 'Retry saving shared favorite',
    });
    await expect(retry).toBeVisible();
    expect((await snapshot(page)).library?.favoritesAccessRefused).toBe(true);
    await page.unroute(contextUrl);
    await page.route(contextUrl, (route) => route.abort());
    await page.reload();
    await nav(page, 'Favorites');
    await shared.click();
    await saved.click();
    await expect(retry).toBeVisible();
    await expect(saved).toBeVisible();
    expect(
        Object.values((await snapshot(page)).sharedFavorites)[0]?.record.pending
    ).toEqual([]);
    await page.unroute(contextUrl);
    await saved.click();
    await expect
        .poll(async () => {
            const list = await request.get(
                `${server}/v1/favorites/sources/${sourceId}/items`,
                {
                    headers: favoriteHeaders,
                }
            );
            return (await list.json()).entries[0]?.state;
        })
        .toMatchObject({ member: false, revision: 2 });
    expect((await snapshot(page)).favorites).toEqual([]);
    expect((await snapshot(page)).library?.favoritesAccessRefused).toBe(false);

    const addedAgain = await request.post(`${server}/v1/favorites/operations`, {
        headers: favoriteHeaders,
        data: {
            address,
            operation: {
                operationId: `synthetic-add-again-${address.sourceIncarnation}`,
                deviceId: 'synthetic-web-device',
                expectedRevision: 2,
                member: true,
                snapshot: { title: 'Synthetic Shared Movie' },
            },
        },
    });
    expect(addedAgain.ok()).toBeTruthy();
    await nav(page, 'Settings');
    await page.getByRole('tab', { name: 'Library & sync' }).click();
    await sharing
        .getByRole('button', { name: 'Refresh favorites now' })
        .click();
    await expect
        .poll(async () => {
            const rows = Object.values((await snapshot(page)).sharedFavorites);
            return rows[0]?.record.state.member;
        })
        .toBe(true);
    await pane.getByRole('button', { name: 'Disconnect library' }).click();
    await expect
        .poll(async () => (await snapshot(page)).library)
        .toBeUndefined();
    expect((await snapshot(page)).favoritesMode).toBe('local');
    await nav(page, 'Favorites');
    await expect(shared).toHaveCount(0);
});
for (const flow of ['favorites', 'home', 'recreated', 'archive'] as const)
    test(
        flow === 'recreated'
            ? 'an old shared channel selection cannot change a recreated source'
            : `an unavailable shared channel can be removed from ${flow} without starting playback`,
        async ({ page, request }) => {
            const recreate = flow === 'recreated';
            const sourceId = 'stalker-unavailable';
            const source = {
                portalUrl: `${stalker}/server/load.php`,
                macAddress: '00:1a:79:00:00:03',
            };
            await put(request, sourceId, source);
            const { instanceId } = await (
                await request.get(`${server}/v1/instance`)
            ).json();
            const favoriteHeaders = {
                ...headers,
                'x-iptvnator-instance-id': instanceId,
            };
            const context = await (
                await request.get(
                    `${server}/v1/favorites/sources/${sourceId}`,
                    {
                        headers: favoriteHeaders,
                    }
                )
            ).json();
            const seeded = await request.post(
                `${server}/v1/favorites/operations`,
                {
                    headers: favoriteHeaders,
                    data: {
                        address: {
                            instanceId,
                            scope: 'shared',
                            sourceId,
                            sourceIncarnation: context.sourceIncarnation,
                            content: {
                                provider: 'stalker',
                                kind: 'live',
                                id: '37199999',
                            },
                        },
                        operation: {
                            operationId: `synthetic-missing-${context.sourceIncarnation}`,
                            deviceId: 'synthetic-web-device',
                            expectedRevision: 0,
                            member: true,
                            snapshot: {
                                title: 'Synthetic unavailable channel',
                            },
                        },
                    },
                }
            );
            expect(seeded.ok()).toBe(true);
            await start(page);
            await fillTvField(
                page.getByLabel('IPTVnator backend URL'),
                backend
            );
            await page
                .getByRole('button', { name: 'Check and connect' })
                .click();
            const pane = await connect(page);
            if (flow === 'archive') {
                const linked = (await snapshot(page)).sources.find(
                    (item) => item.libraryId === sourceId
                );
                if (!linked)
                    throw new Error('Synthetic linked source is missing');
                const address = page.url();
                await page.route(address, (route) =>
                    route.fulfill({
                        contentType: 'text/html',
                        body: '<!doctype html>',
                    })
                );
                try {
                    await page.reload();
                } finally {
                    await page.unroute(address);
                }
                await page.evaluate(async (localId) => {
                    await new Promise<void>((resolve, reject) => {
                        const open = indexedDB.open('iptvnator-tv-user-data');
                        open.onsuccess = () => {
                            const db = open.result;
                            const tx = db.transaction('state', 'readwrite');
                            const store = tx.objectStore('state');
                            const read = store.get('user');
                            read.onsuccess = () => {
                                const saved = read.result;
                                saved.data.favorites.push({
                                    id: 'synthetic-legacy-archive',
                                    sourceId: localId,
                                    kind: 'live',
                                    title: 'Synthetic unavailable channel',
                                    providerId: '37199999',
                                    raw: { id: '37199999', origin: 'itv' },
                                });
                                store.put(saved, 'user');
                            };
                            tx.oncomplete = () => {
                                db.close();
                                resolve();
                            };
                            tx.onerror = () => reject(tx.error);
                        };
                        open.onerror = () => reject(open.error);
                    });
                }, linked.id);
                await page.reload();
                await nav(page, 'Settings');
                await page.getByRole('tab', { name: 'Library & sync' }).click();
            }
            await chooseTv(page, 'Favorites', 'shared');
            if (flow === 'archive')
                await page
                    .getByRole('button', { name: 'Enable without uploading' })
                    .click();
            await expect(
                pane
                    .getByRole('region', { name: 'Shared favorites' })
                    .getByRole('status')
            ).toHaveText('Synced');
            if (flow === 'home') await nav(page, 'Home');
            else {
                await nav(page, 'Favorites');
                await page
                    .getByRole('group', { name: 'Favorite type' })
                    .getByRole('button', { name: /^TV/ })
                    .click();
            }
            const card = page.getByRole('button', {
                name: /Synthetic unavailable channel/,
            });
            await card.click();
            const remove = page.getByRole('button', {
                name: 'Remove from favorites',
                exact: true,
            });
            await expect(remove).toBeVisible();
            if (recreate) {
                expect(
                    (
                        await request.delete(
                            `${server}/v1/playlists/${sourceId}`,
                            { headers }
                        )
                    ).ok()
                ).toBe(true);
                await put(request, sourceId, source);
            }
            await remove.click();
            if (recreate) {
                await expect(
                    page.getByText(
                        'The server source changed. Refresh favorites and select the item again.'
                    )
                ).toBeVisible();
                const list = await request.get(
                    `${server}/v1/favorites/sources/${sourceId}/items`,
                    { headers: favoriteHeaders }
                );
                expect((await list.json()).entries).toEqual([]);
                return;
            }
            await expect(card).toHaveCount(0);
            await expect
                .poll(async () => {
                    const list = await request.get(
                        `${server}/v1/favorites/sources/${sourceId}/items`,
                        { headers: favoriteHeaders }
                    );
                    return (await list.json()).entries[0]?.state.member;
                })
                .toBe(false);
            await expect(card).toHaveCount(0);
        }
    );

test('shared Xtream edits reach the server while an unrelated M3U catalog is loading', async ({
    page,
    request,
}) => {
    const sourceId = 'xtream-queue';
    const m3uId = 'stalled-m3u';
    await put(request, sourceId, {
        serverUrl: xtream,
        username: 'user1',
        password: 'pass1',
    });
    await put(request, m3uId, { url: `${xtream}/playlist.m3u` });
    await start(page);
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    const pane = await connect(page);
    await chooseTv(page, 'Favorites', 'shared');
    const sharing = pane.getByRole('region', { name: 'Shared favorites' });
    await expect(sharing.getByRole('status')).toHaveText('Synced');

    const { instanceId } = await (
        await request.get(`${server}/v1/instance`)
    ).json();
    const favoriteHeaders = {
        ...headers,
        'x-iptvnator-instance-id': instanceId,
    };
    const m3uContext = await (
        await request.get(`${server}/v1/favorites/sources/${m3uId}`, {
            headers: favoriteHeaders,
        })
    ).json();
    await nav(page, 'Sources');
    await page
        .locator('.source-row')
        .filter({ hasText: `Shared ${sourceId}` })
        .getByRole('button')
        .first()
        .click();
    let resume!: () => void;
    const paused = new Promise<void>((resolve) => {
        resume = resolve;
    });
    const parseUrl = '**/parse?*';
    let loading = false;
    await page.route(parseUrl, async (route) => {
        loading = true;
        await paused;
        await route.continue().catch(() => undefined);
    });
    try {
        const seeded = await request.post(`${server}/v1/favorites/operations`, {
            headers: favoriteHeaders,
            data: {
                address: {
                    instanceId,
                    scope: 'shared',
                    sourceId: m3uId,
                    sourceIncarnation: m3uContext.sourceIncarnation,
                    content: await m3uFavoriteReference(
                        'https://media.example/stalled'
                    ),
                },
                operation: {
                    operationId: `synthetic-m3u-${m3uContext.sourceIncarnation}`,
                    deviceId: 'synthetic-web-device',
                    expectedRevision: 0,
                    member: true,
                    snapshot: { title: 'Synthetic missing playlist channel' },
                },
            },
        });
        expect(seeded.ok()).toBe(true);
        await nav(page, 'Settings');
        await page.getByRole('tab', { name: 'Library & sync' }).click();
        await sharing
            .getByRole('button', { name: 'Refresh favorites now' })
            .click();
        await expect.poll(() => loading).toBe(true);
        await expect(
            sharing.getByRole('button', { name: 'Remove unavailable favorite' })
        ).toHaveCount(0);
        await nav(page, 'Movies');
        await page.locator('.poster-card').first().click();
        await page.getByRole('button', { name: '♡ Add to favorites' }).click();
        await expect
            .poll(async () => {
                const list = await request.get(
                    `${server}/v1/favorites/sources/${sourceId}/items`,
                    { headers: favoriteHeaders }
                );
                return (await list.json()).entries[0]?.state.member;
            })
            .toBe(true);
    } finally {
        resume();
    }
    await nav(page, 'Settings');
    await page.getByRole('tab', { name: 'Library & sync' }).click();
    await expect(sharing.getByRole('status')).toContainText(
        '1 server favorites unavailable'
    );
    await page.unroute(parseUrl);
    await page.route(parseUrl, (route) => route.fulfill({ status: 503 }));
    const failed = page.waitForResponse(parseUrl);
    await sharing
        .getByRole('button', { name: 'Refresh favorites now' })
        .click();
    expect((await failed).status()).toBe(503);
    await sharing
        .getByRole('group', { name: 'Synthetic missing playlist channel' })
        .getByRole('button', { name: 'Remove unavailable favorite' })
        .click();
    await expect
        .poll(async () => {
            const response = await request.get(
                `${server}/v1/favorites/sources/${m3uId}/items`,
                { headers: favoriteHeaders }
            );
            return (await response.json()).entries[0]?.state;
        })
        .toMatchObject({ member: false, revision: 2 });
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
    await page.keyboard.press('Escape');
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
    await expect(page.locator('.channel-pane-header')).toBeVisible();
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
    await expect(page.locator('.channel-pane-header')).toContainText(
        'All channels'
    );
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
    await page.keyboard.press('Escape');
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
    await page.keyboard.press('Escape');
    await expect(page.locator('.detail-hero')).toBeVisible();
    const savedFavorite = (await snapshot(page)).favorites[0];
    await put(request, 'account', {
        serverUrl: xtream,
        username: 'minimal',
        password: 'minimal',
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
