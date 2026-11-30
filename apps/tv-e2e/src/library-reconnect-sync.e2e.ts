import { expect, test } from '@playwright/test';
import { backend, chooseTv, fillTvField, start, xtream } from './helpers';
import { connect, headers, put, server, snapshot } from './library-fixtures';

test('library token changes restart an in-flight favorites sync', async ({
    page,
    request,
}) => {
    expect(
        (await request.delete(`${server}/v1/playlists`, { headers })).ok()
    ).toBe(true);
    const sourceId = 'synthetic-token-change';
    await put(request, sourceId, {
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

    const items = `/v1/favorites/sources/${sourceId}/items`;
    let held = false;
    let release: () => void = () => undefined;
    const hold = new Promise<void>((resolve) => {
        release = resolve;
    });
    const newToken = 'synthetic-rotated-token';
    await page.route(`${server}/v1/**`, async (route) => {
        const outgoing = route.request();
        const auth = outgoing.headers()['authorization'];
        if (auth === `Bearer ${newToken}`) {
            await route.continue({
                headers: {
                    ...outgoing.headers(),
                    authorization: headers.Authorization,
                },
            });
            return;
        }
        if (!held && new URL(outgoing.url()).pathname === items) {
            held = true;
            await hold;
            await route.continue().catch(() => undefined);
            return;
        }
        await route.continue();
    });
    try {
        await sharing
            .getByRole('button', { name: 'Refresh favorites now' })
            .click();
        await expect.poll(() => held).toBe(true);
        const requestAfterReconnect = page.waitForRequest(
            (next) =>
                new URL(next.url()).pathname === items &&
                next.headers()['authorization'] === `Bearer ${newToken}`
        );
        await fillTvField(
            pane.getByLabel('Library access token (if required)'),
            newToken
        );
        await pane
            .getByRole('button', { name: 'Connect library', exact: true })
            .click();
        await requestAfterReconnect;
        await expect(sharing.getByRole('status')).toHaveText('Synced');
        expect((await snapshot(page)).library?.token).toBe(newToken);
    } finally {
        release();
    }
});
