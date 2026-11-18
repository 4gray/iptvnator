import { expect, test } from '@playwright/test';
import { backend, chooseTv, fillTvField, nav, start, xtream } from './helpers';
import { connect, headers, put, server, snapshot } from './library-fixtures';

test('repointed sources report the need to refresh the library instead of claiming synchronization', async ({
    page,
    request,
}) => {
    expect(
        (await request.delete(`${server}/v1/playlists`, { headers })).ok()
    ).toBe(true);
    await put(request, 'synthetic-repointed', {
        serverUrl: xtream,
        username: 'user1',
        password: 'pass1',
    });
    await start(page);
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    const pane = await connect(page);
    await chooseTv(page, 'Favorites', 'shared');
    const sharing = pane.getByRole('region', { name: 'Shared favorites' });
    await expect(sharing.getByRole('status')).toHaveText('Synced');
    expect(
        (await snapshot(page)).sharedFavoriteContexts['synthetic-repointed']
    ).toBeDefined();
    await put(request, 'synthetic-repointed', {
        serverUrl: xtream,
        username: 'synthetic-replacement',
        password: 'synthetic-password',
    });
    await sharing
        .getByRole('button', { name: 'Refresh favorites now', exact: true })
        .click();
    await expect
        .poll(
            async () =>
                (await snapshot(page)).sharedFavoriteContexts[
                    'synthetic-repointed'
                ]
        )
        .toBeUndefined();
    await expect(sharing.getByRole('status')).toContainText('Not synchronized');
    await expect(sharing.getByRole('status')).toContainText(
        'Refresh library sources'
    );
    await expect(sharing.getByRole('status')).toContainText(
        '1 sources could not be refreshed'
    );
});

for (const healthy of [false, true])
    test(`retirement during favorite delivery reports failure and retains healthy deliveries (${healthy})`, async ({
        page,
        request,
    }) => {
        expect(
            (await request.delete(`${server}/v1/playlists`, { headers })).ok()
        ).toBe(true);
        const retired = 'synthetic-delivery-retired';
        const ids = [retired, ...(healthy ? ['synthetic-healthy'] : [])];
        const fields = {
            serverUrl: xtream,
            username: 'user1',
            password: 'pass1',
        };
        for (const id of ids) await put(request, id, fields);
        await start(page);
        await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
        await page.getByRole('button', { name: 'Check and connect' }).click();
        const pane = await connect(page);
        await chooseTv(page, 'Favorites', 'shared');
        const sharing = pane.getByRole('region', { name: 'Shared favorites' });
        await expect(sharing.getByRole('status')).toHaveText('Synced');
        let deliver = false;
        let replaced = false;
        await page.route(`${server}/v1/favorites/operations`, async (route) => {
            if (!deliver) return route.fulfill({ status: 503 });
            if (
                route.request().postDataJSON().address.sourceId === retired &&
                !replaced
            ) {
                replaced = true;
                expect(
                    (
                        await request.delete(
                            `${server}/v1/playlists/${retired}`,
                            { headers }
                        )
                    ).ok()
                ).toBe(true);
                await put(request, retired, fields);
            }
            return route.continue();
        });
        for (const id of ids) {
            await nav(page, 'Sources');
            await page
                .locator('.source-row')
                .filter({ hasText: `Shared ${id}` })
                .getByRole('button')
                .first()
                .click();
            await nav(page, 'Movies');
            await page.locator('.poster-card').first().click();
            await page
                .getByRole('button', { name: '♡ Add to favorites' })
                .click();
            await expect(
                page.getByRole('button', { name: '♥ Saved' })
            ).toBeVisible();
        }
        await nav(page, 'Settings');
        await page
            .getByRole('tab', { name: 'Library & sync', exact: false })
            .click();
        await expect(sharing.getByRole('status')).toHaveText(
            'Not synchronized'
        );
        deliver = true;
        await sharing
            .getByRole('button', { name: 'Refresh favorites now', exact: true })
            .click();
        await expect
            .poll(
                async () =>
                    (await snapshot(page)).sharedFavoriteContexts[retired]
            )
            .toBeUndefined();
        await expect(sharing.getByRole('status')).toContainText(
            healthy ? 'Partially synchronized' : 'Not synchronized'
        );
        await expect(sharing.getByRole('status')).toContainText(
            'Refresh library sources'
        );
        await expect(sharing.getByRole('status')).toContainText(
            '1 sources could not be refreshed'
        );
        const data = await snapshot(page);
        expect(
            data.favorites.some((item) =>
                data.sources.some(
                    (source) =>
                        source.id === item.sourceId &&
                        source.libraryId === retired
                )
            )
        ).toBe(true);
        if (healthy) {
            const response = await request.get(
                `${server}/v1/favorites/sources/synthetic-healthy/items`,
                {
                    headers: {
                        ...headers,
                        'x-iptvnator-instance-id': data.library!.instanceId,
                    },
                }
            );
            expect((await response.json()).entries[0]?.state.member).toBe(true);
        }
    });

test('a replaced queued M3U source is counted as unrefreshed', async ({
    page,
    request,
}) => {
    expect(
        (await request.delete(`${server}/v1/playlists`, { headers })).ok()
    ).toBe(true);
    await put(request, 'a-synthetic', {
        serverUrl: xtream,
        username: 'user1',
        password: 'pass1',
    });
    const playlist = (url: string) => ({
        playlist: { items: [{ name: 'Synthetic channel', url }] },
    });
    await put(request, 'b-synthetic', playlist('https://media.example/first'));
    await start(page);
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    const pane = await connect(page);
    await chooseTv(page, 'Favorites', 'shared');
    const sharing = pane.getByRole('region', { name: 'Shared favorites' });
    await expect(sharing.getByRole('status')).toHaveText('Synced');
    let blocked = false;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    await page.route(
        `${server}/v1/favorites/sources/a-synthetic/items**`,
        async (route) => {
            blocked = true;
            await gate;
            await route.continue();
        }
    );
    try {
        await sharing
            .getByRole('button', { name: 'Refresh favorites now', exact: true })
            .click();
        await expect.poll(() => blocked).toBe(true);
        await put(
            request,
            'b-synthetic',
            playlist('https://media.example/second')
        );
        await pane
            .getByRole('button', { name: 'Refresh library now', exact: true })
            .click();
        await expect
            .poll(
                async () =>
                    (await snapshot(page)).sources.find(
                        (s) => s.libraryId === 'b-synthetic'
                    )?.m3uItems?.[0]?.url
            )
            .toBe('https://media.example/second');
        release();
        await expect(sharing.getByRole('status')).toContainText(
            'Partially synchronized'
        );
        await expect(sharing.getByRole('status')).toContainText(
            '1 sources could not be refreshed'
        );
        await expect(sharing.getByRole('status')).toContainText(
            'Refresh library sources'
        );
    } finally {
        release();
    }
});
