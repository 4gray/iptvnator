import { expect, test } from '@playwright/test';
import { backend, chooseTv, fillTvField, nav, start, xtream } from './helpers';
import { connect, headers, put, server, snapshot } from './library-fixtures';
import { playLive } from './live-media';

test('a refreshed linked M3U channel plays in TV-only mode without borrowing its retired checkpoint', async ({
    page,
    request,
}) => {
    expect(
        (await request.delete(`${server}/v1/playlists`, { headers })).ok()
    ).toBe(true);
    const sourceId = 'synthetic-tv-only-playlist';
    const url = `${xtream}/stream/synthetic-channel`;
    const playlist = (name: string) => ({
        playlist: { items: [{ name, url }] },
    });
    await put(request, sourceId, playlist('Synthetic original channel'));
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
    const incarnation = (await snapshot(page)).sharedFavoriteContexts[sourceId]
        .sourceIncarnation;
    await playLive(page);
    await expect
        .poll(
            async () =>
                (await snapshot(page)).history[0]?.item.raw
                    .sharedFavoriteIncarnation
        )
        .toBe(incarnation);
    const id = (await snapshot(page)).history[0].item.id;
    await page.keyboard.press('Escape');
    await nav(page, 'Settings');
    await page
        .getByRole('tab', { name: 'Library & sync', exact: false })
        .click();
    await chooseTv(page, 'Favorites', 'local');
    await put(request, sourceId, playlist('Synthetic refreshed channel'));
    await pane
        .getByRole('button', { name: 'Refresh library now', exact: true })
        .click();
    await expect
        .poll(
            async () =>
                (await snapshot(page)).sharedFavoriteContexts[sourceId]
                    ?.sourceIncarnation
        )
        .not.toBe(incarnation);
    const before = (await snapshot(page)).positions[id];
    await playLive(page);
    await expect
        .poll(async () => (await snapshot(page)).history[0]?.item.id)
        .not.toBe(id);
    expect((await snapshot(page)).positions[id]).toEqual(before);
});

test('TV-only favorite cannot archive a stream removed while its details are open', async ({
    page,
    request,
}) => {
    expect(
        (await request.delete(`${server}/v1/playlists`, { headers })).ok()
    ).toBe(true);
    const sourceId = 'synthetic-tv-only-vod';
    const playlist = (slug: string) => ({
        playlist: {
            items: [
                {
                    name: 'Synthetic movie',
                    url: `${xtream}/movie/synthetic-user/synthetic-password/${slug}.mp4`,
                },
            ],
        },
    });
    await put(request, sourceId, playlist('old'));
    await start(page);
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    const pane = await connect(page);
    await expect(pane.getByRole('status')).toContainText('Connected');
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    const save = page.getByRole('button', { name: '♡ Add to favorites' });
    await expect(save).toBeVisible();
    await put(request, sourceId, playlist('new'));
    await page.evaluate(() =>
        document.dispatchEvent(new Event('visibilitychange'))
    );
    await expect
        .poll(
            async () =>
                (await snapshot(page)).sources.find(
                    (s) => s.libraryId === sourceId
                )?.m3uItems?.[0]?.url
        )
        .toMatch(/new\.mp4$/);
    await save.click();
    await expect(
        page.getByText(
            'The server source changed. Refresh favorites and select the item again.'
        )
    ).toBeVisible();
    expect((await snapshot(page)).favorites).toEqual([]);
});

test('TV-only library refresh tracks a recreated Xtream source without sharing favorites', async ({
    page,
    request,
}) => {
    expect(
        (await request.delete(`${server}/v1/playlists`, { headers })).ok()
    ).toBe(true);
    const sourceId = 'synthetic-local-recreated';
    const config = { serverUrl: xtream, username: 'user1', password: 'pass1' };
    await put(request, sourceId, config);
    await start(page);
    const writes: string[] = [];
    await page.route(`${server}/v1/favorites/**`, (route) => {
        if (
            route.request().method() !== 'GET' ||
            route.request().url().includes('/items')
        )
            writes.push(route.request().method());
        return route.continue();
    });
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    const pane = await connect(page);
    const before = (await snapshot(page)).sharedFavoriteContexts[sourceId]
        ?.sourceIncarnation;
    expect(before).toBeTruthy();
    await playLive(page);
    const original = (await snapshot(page)).history[0].item.id;
    await page.keyboard.press('Escape');
    await nav(page, 'Settings');
    await page
        .getByRole('tab', { name: 'Library & sync', exact: false })
        .click();
    const contextUrl = `${server}/v1/favorites/sources/${sourceId}`;
    await page.route(contextUrl, (route) => route.fulfill({ status: 503 }));
    await pane
        .getByRole('button', { name: 'Refresh library now', exact: true })
        .click();
    await expect(pane.getByRole('status')).toContainText('Not synchronized');
    expect(
        (await snapshot(page)).sharedFavoriteContexts[sourceId]
            ?.sourceIncarnation
    ).toBe(before);
    await page.unroute(contextUrl);
    expect(
        (
            await request.delete(`${server}/v1/playlists/${sourceId}`, {
                headers,
            })
        ).ok()
    ).toBe(true);
    await put(request, sourceId, config);
    await pane
        .getByRole('button', { name: 'Refresh library now', exact: true })
        .click();
    await expect
        .poll(
            async () =>
                (await snapshot(page)).sharedFavoriteContexts[sourceId]
                    ?.sourceIncarnation
        )
        .not.toBe(before);
    expect(
        (await snapshot(page)).sharedFavoriteContexts[sourceId]
            ?.sourceIncarnation
    ).toBeTruthy();
    const old = (await snapshot(page)).positions[original];
    await playLive(page);
    await expect
        .poll(async () => (await snapshot(page)).history[0]?.item.id)
        .not.toBe(original);
    expect((await snapshot(page)).positions[original]).toEqual(old);
    expect(writes).toEqual([]);
});
