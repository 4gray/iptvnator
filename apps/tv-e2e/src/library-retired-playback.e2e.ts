import { expect, test } from '@playwright/test';
import { resolveFavoriteMedia } from '@iptvnator/tv/data-access';
import {
    backend,
    cardAction,
    chooseTv,
    fillTvField,
    nav,
    stalker,
    start,
    xtream,
} from './helpers';
import { connect, headers, put, server, snapshot } from './library-fixtures';
import { prepareLiveMedia } from './live-media';
import type { UserData } from '@iptvnator/tv/util';

test('library reconnect verifies TV-only source identity when the server URL changes', async ({
    page,
    request,
}) => {
    expect(
        (await request.delete(`${server}/v1/playlists`, { headers })).ok()
    ).toBe(true);
    const id = 'synthetic-reconnect';
    await put(request, id, {
        serverUrl: xtream,
        username: 'user1',
        password: 'pass1',
    });
    await start(page);
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    const pane = await connect(page);
    await chooseTv(page, 'Favorites', 'shared');
    await expect(
        pane
            .getByRole('region', { name: 'Shared favorites' })
            .getByRole('status')
    ).toHaveText('Synced');
    const original = await snapshot(page);
    expect(original.sharedFavoriteContexts[id]).toBeDefined();
    const alternateUrl = server.replace('127.0.0.1', 'localhost');
    await fillTvField(pane.getByLabel('Library server URL'), alternateUrl);
    await fillTvField(
        pane.getByLabel('Library access token (if required)'),
        'tv-library-test'
    );
    await pane
        .getByRole('button', { name: 'Connect library', exact: true })
        .click();
    await expect
        .poll(async () => {
            const data = await snapshot(page);
            return {
                url: data.library?.url,
                instanceId: data.library?.instanceId,
                mode: data.favoritesMode,
                context: data.sharedFavoriteContexts[id],
            };
        })
        .toEqual({
            url: alternateUrl,
            instanceId: original.library?.instanceId,
            mode: 'local',
            context: original.sharedFavoriteContexts[id],
        });
    await page.route(`${alternateUrl}/v1/instance`, async (route) => {
        const response = await route.fetch();
        await route.fulfill({
            response,
            json: { ...(await response.json()), capabilities: [] },
        });
    });
    await pane.getByRole('button', { name: 'Refresh library now' }).click();
    await expect(pane.getByRole('alert')).toContainText(
        'Source identities could not be checked'
    );
    expect((await snapshot(page)).sharedFavoriteContexts[id]).toEqual(
        original.sharedFavoriteContexts[id]
    );
});

test('retired shared History playback cannot resolve a replacement stream or overwrite its checkpoint', async ({
    page,
    request,
}) => {
    expect(
        (await request.delete(`${server}/v1/playlists`, { headers })).ok()
    ).toBe(true);
    const sourceId = 'synthetic-retired-history';
    const connection = {
        portalUrl: `${stalker}/server/load.php`,
        macAddress: '00:1a:79:00:00:03',
    };
    await put(request, sourceId, connection);
    await start(page);
    let channelReads = 0;
    await page.route('**/stalker?**', (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
        const row = {
            id: '42',
            name: 'Synthetic replacement channel',
            cmd: `${xtream}/stream/synthetic-replacement`,
            use_http_tmp_link: 0,
            wowza_tmp_link: 0,
        };
        if (action === 'get_all_channels') {
            channelReads++;
            return route.fulfill({ json: { payload: { js: [row] } } });
        }
        if (action === 'get_ordered_list')
            return route.fulfill({
                json: { payload: { js: { total_items: 1, data: [row] } } },
            });
        return route.fallback();
    });
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    const pane = await connect(page);
    await chooseTv(page, 'Favorites', 'shared');
    await expect(
        pane
            .getByRole('region', { name: 'Shared favorites' })
            .getByRole('status')
    ).toHaveText('Synced');
    const data = await snapshot(page);
    const source = data.sources.find((entry) => entry.libraryId === sourceId)!;
    const context = data.sharedFavoriteContexts[sourceId];
    const item = resolveFavoriteMedia(
        source,
        {
            instanceId: data.library!.instanceId,
            scope: 'shared',
            sourceId,
            sourceIncarnation: context.sourceIncarnation,
            content: { provider: 'stalker', kind: 'live', id: '42' },
        },
        { title: 'Synthetic original channel' }
    );
    expect(item).toBeTruthy();
    item!.raw.sharedFavoriteIncarnation = context.sourceIncarnation;
    const address = page.url();
    await page.route(address, (route) =>
        route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
    );
    try {
        await page.goto(address);
    } finally {
        await page.unroute(address);
    }
    const progress = { item: item!, seconds: 25, duration: 100, updated: 1 };
    await page.evaluate(async (progress) => {
        const db = await new Promise<IDBDatabase>((resolve) => {
            const r = indexedDB.open('iptvnator-tv-user-data');
            r.onsuccess = () => resolve(r.result);
        });
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction('state', 'readwrite');
            const store = tx.objectStore('state');
            const r = store.get('user');
            r.onsuccess = () => {
                const saved = r.result as { data: UserData };
                saved.data.history = [progress];
                saved.data.positions = { [progress.item.id]: progress };
                store.put(saved, 'user');
            };
            tx.oncomplete = () => {
                db.close();
                resolve();
            };
            tx.onerror = () => {
                db.close();
                reject(new Error('Synthetic history save failed'));
            };
        });
    }, progress);
    expect(
        (
            await request.delete(`${server}/v1/playlists/${sourceId}`, {
                headers,
            })
        ).ok()
    ).toBe(true);
    await put(request, sourceId, connection);
    const next = await (
        await request.get(`${server}/v1/favorites/sources/${sourceId}`, {
            headers: {
                ...headers,
                'x-iptvnator-instance-id': data.library!.instanceId,
            },
        })
    ).json();
    await page.goto(address);
    await expect
        .poll(
            async () =>
                (await snapshot(page)).sharedFavoriteContexts[sourceId]
                    ?.sourceIncarnation
        )
        .toBe(next.sourceIncarnation);
    const video = await prepareLiveMedia(page);
    await nav(page, 'History');
    await page.waitForLoadState('networkidle');
    const reads = channelReads;
    await cardAction(page, page.locator('.resume-card').first(), 'Watch live');
    await expect(page.getByRole('alert')).toContainText(
        'Playback could not be resolved'
    );
    expect(channelReads).toBe(reads);
    expect((await snapshot(page)).positions[progress.item.id]).toEqual(
        progress
    );
    await nav(page, 'TV');
    await page.locator('.channel').first().click();
    await expect
        .poll(() =>
            video.evaluate((element: HTMLVideoElement) => element.currentTime)
        )
        .toBeGreaterThan(0.1);
    const current = await snapshot(page);
    expect(current.positions[progress.item.id]).toEqual(progress);
    expect(
        Object.values(current.positions).some(
            (entry) =>
                entry.item.raw.sharedFavoriteIncarnation ===
                next.sourceIncarnation
        )
    ).toBe(true);
});
