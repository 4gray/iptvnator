import { expect, test } from '@playwright/test';
import { chooseTv, fillTvField, nav, start, xtream } from './helpers';
import { tvOrigins } from '../ports';

test('linked server browsing carries details through its own authenticated gateway without a separate backend', async ({
    page,
    request,
}) => {
    const server = tvOrigins.library;
    const headers = { Authorization: 'Bearer tv-library-test' };
    expect(
        (await request.delete(server + '/v1/playlists', { headers })).ok()
    ).toBeTruthy();
    expect(
        (
            await request.put(server + '/v1/playlists/paired-source', {
                headers,
                data: {
                    _id: 'paired-source',
                    title: 'Synthetic linked source',
                    importDate: '',
                    lastUsage: '',
                    autoRefresh: false,
                    count: 0,
                    serverUrl: xtream,
                    username: 'user1',
                    password: 'pass1',
                },
            })
        ).ok()
    ).toBeTruthy();
    await start(page);
    const settings = async () => {
        await nav(page, 'Settings');
        await page.getByRole('tab', { name: 'Library & sync' }).click();
    };
    await settings();
    await fillTvField(page.getByLabel('Library server URL'), server);
    await fillTvField(
        page.getByLabel('Library access token (if required)'),
        'tv-library-test'
    );
    await page
        .getByRole('button', { name: 'Connect library', exact: true })
        .click();
    const pane = page.locator('form').filter({
        has: page.getByRole('heading', { name: 'Search and browsing' }),
    });
    await expect(
        pane.getByRole('combobox', { name: 'Search and browsing' })
    ).toHaveText('Use this TV');
    await expect(
        pane.getByText('Use my server requires a compatible Xtream source')
    ).toHaveCount(0);
    const account = page.waitForResponse(
        (res) =>
            res.url().startsWith(server + '/xtream?') &&
            new URL(res.url()).searchParams.get('action') === 'get_account_info'
    );
    await chooseTv(page, 'Search and browsing', 'server');
    await pane.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(pane.getByRole('status')).toHaveText('Saved.');
    expect((await account).ok()).toBeTruthy();
    const details = page.waitForResponse(
        (res) =>
            res
                .url()
                .startsWith(
                    server + '/v1/playlists/paired-source/provider-meta?'
                ) &&
            new URL(res.url()).searchParams.get('action') === 'get_vod_info'
    );
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    const reply = await details;
    expect(reply.ok()).toBeTruthy();
    expect(reply.request().headers().authorization).toBe(
        'Bearer tv-library-test'
    );
    const query = new URL(reply.url()).searchParams;
    expect([...query.keys()].sort()).toEqual(['action', 'mediaId']);
    expect(query.get('mediaId')).toMatch(/^[0-9]+$/);
    const instance = await request.get(server + '/v1/instance');
    const stored = await request.get(server + '/v1/playlists/paired-source', {
        headers,
    });
    expect(stored.ok()).toBeTruthy();
    expect(reply.request().headers()['x-iptvnator-instance-id']).toBe(
        (await instance.json()).instanceId
    );
    expect(reply.request().headers()['if-match']).toBe(
        stored.headers()['etag']
    );
    await settings();
    const direct = page.waitForResponse(
        (res) =>
            res.url().startsWith(xtream + '/player_api.php?') &&
            new URL(res.url()).searchParams.get('action') === 'get_account_info'
    );
    await chooseTv(page, 'Search and browsing', 'tv');
    await pane.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(pane.getByRole('status')).toHaveText('Saved.');
    expect((await direct).ok()).toBeTruthy();
    await nav(page, 'Movies');
    await expect(page.locator('.poster-card').first()).toBeVisible();
});
