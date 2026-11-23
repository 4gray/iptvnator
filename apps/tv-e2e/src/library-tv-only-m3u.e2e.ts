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
            async () => (await snapshot(page)).sharedFavoriteContexts[sourceId]
        )
        .toBeUndefined();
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
