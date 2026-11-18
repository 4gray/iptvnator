import { expect, test } from '@playwright/test';
import { m3uFavoriteReference } from '@iptvnator/shared/interfaces/favorites-sync';
import { backend, chooseTv, fillTvField, nav, start, xtream } from './helpers';
import { connect, headers, put, server } from './library-fixtures';

test('manual M3U reload survives an edit queued during delivery', async ({
    page,
    request,
}) => {
    expect(
        (await request.delete(`${server}/v1/playlists`, { headers })).ok()
    ).toBe(true);
    await put(request, 'a-active', {
        serverUrl: xtream,
        username: 'user1',
        password: 'pass1',
    });
    await put(request, 'b-playlist', { url: `${xtream}/synthetic.m3u` });
    const { instanceId } = await (
        await request.get(`${server}/v1/instance`)
    ).json();
    const auth = { ...headers, 'x-iptvnator-instance-id': instanceId };
    const context = await (
        await request.get(`${server}/v1/favorites/sources/b-playlist`, {
            headers: auth,
        })
    ).json();
    const channel = 'https://media.example/synthetic-channel';
    expect(
        (
            await request.post(`${server}/v1/favorites/operations`, {
                headers: auth,
                data: {
                    address: {
                        instanceId,
                        scope: 'shared',
                        sourceId: 'b-playlist',
                        sourceIncarnation: context.sourceIncarnation,
                        content: await m3uFavoriteReference(channel),
                    },
                    operation: {
                        operationId: `synthetic-manual-${context.sourceIncarnation}`,
                        deviceId: 'synthetic-device',
                        expectedRevision: 0,
                        member: true,
                    },
                },
            })
        ).ok()
    ).toBe(true);
    await start(page);
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    const pane = await connect(page);
    let reads = 0;
    await page.route(`${backend}/parse?**`, async (route) => {
        reads++;
        await route.fulfill({
            json: {
                playlist: {
                    items: [{ name: 'Synthetic channel', url: channel }],
                },
            },
        });
    });
    await chooseTv(page, 'Favorites', 'shared');
    const sharing = pane.getByRole('region', { name: 'Shared favorites' });
    await expect(sharing.getByRole('status')).toHaveText('Synced');
    expect(reads).toBe(1);
    let blocked = false,
        fail = true;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    await page.route(`${server}/v1/favorites/operations`, async (route) => {
        if (fail) return route.fulfill({ status: 503 });
        blocked = true;
        await gate;
        await route.continue();
    });
    const save = async (index: number) => {
        await nav(page, 'Movies');
        await page.locator('.poster-card').nth(index).click();
        await page
            .getByRole('button', { name: '♡ Add to favorites', exact: true })
            .click();
    };
    try {
        await save(0);
        await nav(page, 'Settings');
        await page.getByRole('tab', { name: 'Library & sync' }).click();
        await expect(sharing.getByRole('status')).toHaveText(
            'Not synchronized'
        );
        fail = false;
        await sharing
            .getByRole('button', { name: 'Refresh favorites now', exact: true })
            .click();
        await expect.poll(() => blocked).toBe(true);
        await save(1);
        await expect(
            page.getByRole('button', { name: '♥ Saved', exact: true })
        ).toBeVisible();
    } finally {
        release();
    }
    await expect.poll(() => reads).toBeGreaterThan(1);
});
