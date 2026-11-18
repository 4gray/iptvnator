import { expect, test } from '@playwright/test';
import { backend, chooseTv, fillTvField, nav, start, xtream } from './helpers';
import { connect, headers, put, server, snapshot } from './library-fixtures';

test('favorite toggles across padded catalog and canonical shared cards retain both clicks', async ({
    page,
    request,
}) => {
    expect(
        (await request.delete(`${server}/v1/playlists`, { headers })).ok()
    ).toBe(true);
    const sourceId = 'synthetic-favorite-order';
    await put(request, sourceId, {
        serverUrl: xtream,
        username: 'user1',
        password: 'pass1',
    });
    const { instanceId } = await (
        await request.get(`${server}/v1/instance`)
    ).json();
    const auth = { ...headers, 'x-iptvnator-instance-id': instanceId };
    const context = await (
        await request.get(`${server}/v1/favorites/sources/${sourceId}`, {
            headers: auth,
        })
    ).json();
    expect(
        (
            await request.post(`${server}/v1/favorites/operations`, {
                headers: auth,
                data: {
                    address: {
                        instanceId,
                        scope: 'shared',
                        sourceId,
                        sourceIncarnation: context.sourceIncarnation,
                        content: {
                            provider: 'xtream',
                            kind: 'movie',
                            id: '42',
                        },
                    },
                    operation: {
                        operationId: 'synthetic-initial-membership',
                        deviceId: 'synthetic-device',
                        expectedRevision: 0,
                        member: true,
                        snapshot: {
                            title: 'Synthetic movie',
                            tmdbId: '100',
                            releaseYear: '2020',
                        },
                    },
                },
            })
        ).ok()
    ).toBe(true);
    await start(page);
    await page.route(`${backend}/xtream?**`, (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
        const movie = {
            stream_id: action === 'get_vod_streams' ? '0042' : '42',
            name: 'Synthetic movie',
            tmdb_id: 100,
            year: '2020',
            container_extension: 'mp4',
        };
        if (action === 'get_vod_streams')
            return route.fulfill({ json: { payload: [movie] } });
        if (action === 'get_vod_info')
            return route.fulfill({
                json: { payload: { info: movie, movie_data: movie } },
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
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    let held = false;
    await page.route(
        `${server}/v1/favorites/sources/${sourceId}`,
        async (route) => {
            if (!held) {
                held = true;
                await gate;
            }
            await route.continue().catch(() => undefined);
        }
    );
    try {
        await page.getByRole('button', { name: '♥ Saved' }).click();
        await expect.poll(() => held).toBe(true);
        await nav(page, 'Favorites');
        await page.locator('.poster-card').first().click();
        await page.getByRole('button', { name: '♥ Saved' }).click();
        release();
        await expect
            .poll(
                async () =>
                    Object.values((await snapshot(page)).sharedFavorites)[0]
                        .record.state.revision
            )
            .toBe(3);
        const entry = Object.values((await snapshot(page)).sharedFavorites)[0];
        expect(entry.record.state.member).toBe(true);
        await expect(
            page.getByRole('button', { name: '♥ Saved' })
        ).toBeVisible();
    } finally {
        release();
    }
});
