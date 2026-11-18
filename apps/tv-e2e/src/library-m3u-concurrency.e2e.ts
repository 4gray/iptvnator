import { expect, test } from '@playwright/test';
import { m3uFavoriteReference } from '@iptvnator/shared/interfaces/favorites-sync';
import { backend, chooseTv, fillTvField, start, xtream } from './helpers';
import { connect, headers, put, server, snapshot } from './library-fixtures';

test('cold M3U favorites hydrate one playlist at a time after memberships arrive', async ({
    page,
    request,
}) => {
    expect(
        (await request.delete(`${server}/v1/playlists`, { headers })).ok()
    ).toBe(true);
    await put(request, 'a-healthy', {
        serverUrl: xtream,
        username: 'user1',
        password: 'pass1',
    });
    const ids = ['b-synthetic-one', 'c-synthetic-two'];
    for (const id of ids)
        await put(request, id, { url: `${xtream}/${id}.m3u` });
    const { instanceId } = await (
        await request.get(`${server}/v1/instance`)
    ).json();
    const auth = { ...headers, 'x-iptvnator-instance-id': instanceId };
    const urls = ['https://media.example/one', 'https://media.example/two'];
    for (const [index, id] of ids.entries()) {
        const context = await (
            await request.get(`${server}/v1/favorites/sources/${id}`, {
                headers: auth,
            })
        ).json();
        const response = await request.post(
            `${server}/v1/favorites/operations`,
            {
                headers: auth,
                data: {
                    address: {
                        instanceId,
                        scope: 'shared',
                        sourceId: id,
                        sourceIncarnation: context.sourceIncarnation,
                        content: await m3uFavoriteReference(urls[index]),
                    },
                    operation: {
                        operationId: `synthetic-membership-${index}`,
                        deviceId: 'synthetic-device',
                        expectedRevision: 0,
                        member: true,
                        snapshot: { title: `Synthetic channel ${index}` },
                    },
                },
            }
        );
        expect(response.ok()).toBe(true);
    }
    await start(page);
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    const pane = await connect(page);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    let active = 0;
    let peak = 0;
    let completed = 0;
    let unavailable = false;
    await page.route(`${backend}/parse?**`, async (route) => {
        if (unavailable) return route.abort();
        active++;
        peak = Math.max(peak, active);
        try {
            await gate;
            await route.fulfill({
                json: {
                    playlist: {
                        items: urls.map((url, index) => ({
                            url,
                            name: `Synthetic channel ${index}`,
                        })),
                    },
                },
            });
            completed++;
        } finally {
            active--;
        }
    });
    try {
        await chooseTv(page, 'Favorites', 'shared');
        await expect.poll(() => active).toBeGreaterThan(0);
        await expect(
            pane
                .getByRole('region', { name: 'Shared favorites' })
                .getByRole('status')
        ).toContainText('Loading favorites');
        await expect
            .poll(
                async () =>
                    Object.keys((await snapshot(page)).sharedFavorites).length
            )
            .toBe(2);
        // Observe overlap while the first download remains paused.
        await page.waitForTimeout(500);
        expect(peak).toBe(1);
    } finally {
        release();
    }
    await expect.poll(() => completed).toBe(2);
    await expect(
        pane
            .getByRole('region', { name: 'Shared favorites' })
            .getByRole('status')
    ).toHaveText('Synced');
    expect(peak).toBe(1);
    unavailable = true;
    await pane
        .getByRole('region', { name: 'Shared favorites' })
        .getByRole('button', { name: 'Refresh favorites now', exact: true })
        .click();
    const status = pane
        .getByRole('region', { name: 'Shared favorites' })
        .getByRole('status');
    await expect(status).toContainText('could not be refreshed');
    await expect(status).not.toContainText('favorites unavailable');
    for (const entry of Object.values((await snapshot(page)).sharedFavorites)) {
        expect(entry.m3uMissing).toBe(false);
        expect(entry.media).toBeDefined();
    }
});
