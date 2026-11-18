import { expect, test } from '@playwright/test';
import { backend, chooseTv, fillTvField, start, xtream } from './helpers';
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
