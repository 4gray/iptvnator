import { expect, test } from '@playwright/test';
import { backend, chooseTv, fillTvField, nav, start, xtream } from './helpers';
import { connect, headers, put, server, snapshot } from './library-fixtures';

test('a failed source refresh leaves other sources able to deliver shared favorites', async ({
    page,
    request,
}) => {
    expect(
        (await request.delete(`${server}/v1/playlists`, { headers })).ok()
    ).toBe(true);
    await put(request, 'broken', {
        serverUrl: xtream,
        username: 'synthetic-broken',
        password: 'synthetic',
    });
    await put(request, 'healthy', {
        serverUrl: xtream,
        username: 'user1',
        password: 'pass1',
    });
    await start(page);
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    const pane = await connect(page);
    await page.route(`${server}/v1/favorites/sources/broken`, (route) =>
        route.fulfill({ status: 503 })
    );
    await chooseTv(page, 'Favorites', 'shared');
    await expect(
        pane
            .getByRole('region', { name: 'Shared favorites' })
            .getByRole('status')
    ).toContainText('Partially synchronized');
    await nav(page, 'Sources');
    await page
        .locator('.source-row')
        .filter({ hasText: 'Shared healthy' })
        .getByRole('button')
        .first()
        .click();
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await page.getByRole('button', { name: '♡ Add to favorites' }).click();
    const { instanceId } = await (
        await request.get(`${server}/v1/instance`)
    ).json();
    await expect
        .poll(async () => {
            const list = await request.get(
                `${server}/v1/favorites/sources/healthy/items`,
                {
                    headers: {
                        ...headers,
                        'x-iptvnator-instance-id': instanceId,
                    },
                }
            );
            return (await list.json()).entries[0]?.state.member;
        })
        .toBe(true);
});

test('a first verified favorite supports overlapping toggles and further edits', async ({
    page,
    request,
}) => {
    expect(
        (await request.delete(`${server}/v1/playlists`, { headers })).ok()
    ).toBe(true);
    await put(request, 'first-save', {
        serverUrl: xtream,
        username: 'user1',
        password: 'pass1',
    });
    await start(page);
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    await connect(page);
    let release!: () => void;
    const paused = new Promise<void>((resolve) => {
        release = resolve;
    });
    let first = true;
    let verificationRequests = 0;
    let releaseEdits!: () => void;
    const editsPaused = new Promise<void>((resolve) => {
        releaseEdits = resolve;
    });
    await page.route(
        `${server}/v1/favorites/sources/first-save`,
        async (route) => {
            if (first) {
                first = false;
                await paused;
            } else if (verificationRequests < 2) {
                verificationRequests++;
                await editsPaused;
            }
            await route.continue().catch(() => undefined);
        }
    );
    try {
        await chooseTv(page, 'Favorites', 'shared');
        await nav(page, 'Movies');
        await page.locator('.poster-card').first().click();
        await page
            .getByRole('button', { name: '♡ Add to favorites' })
            .evaluate((button) => {
                (button as HTMLButtonElement).click();
                (button as HTMLButtonElement).click();
            });
        await expect.poll(() => verificationRequests).toBe(2);
        releaseEdits();
        await expect
            .poll(
                async () =>
                    Object.values((await snapshot(page)).sharedFavorites)[0]
                        ?.record.pending.length
            )
            .toBe(2);
        expect(
            Object.values((await snapshot(page)).sharedFavorites)[0].record
                .state.member
        ).toBe(false);
        await page.getByRole('button', { name: '♡ Add to favorites' }).click();
        await expect(
            page.getByRole('button', { name: '♥ Saved' })
        ).toBeVisible();
        await page.getByRole('button', { name: '♥ Saved' }).click();
        await expect(
            page.getByRole('button', { name: '♡ Add to favorites' })
        ).toBeVisible();
        expect(
            Object.values((await snapshot(page)).sharedFavorites)[0].record
                .state.member
        ).toBe(false);
    } finally {
        releaseEdits();
        release();
    }
});
