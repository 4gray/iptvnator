import { expect, test } from '@playwright/test';
import { m3uFavoriteReference } from '@iptvnator/shared/interfaces/favorites-sync';
import { backend, chooseTv, fillTvField, start, xtream } from './helpers';
import { connect, headers, put, server, snapshot } from './library-fixtures';

test('TV verifies a URL source with metadata and a file source with its payload', async ({
    page,
    request,
}) => {
    expect(
        (await request.delete(`${server}/v1/playlists`, { headers })).ok()
    ).toBe(true);
    const payload = {
        items: [
            { name: 'Synthetic channel', url: 'https://media.example/channel' },
        ],
    };
    await put(request, 'a-url', {
        url: `${xtream}/synthetic.m3u`,
        playlist: payload,
    });
    await put(request, 'b-file', { playlist: payload });
    const urlReads: string[] = [];
    const fileReads: string[] = [];
    page.on('request', (request) => {
        if (!request.url().startsWith(`${server}/v1/playlists/`)) return;
        const url = new URL(request.url());
        if (url.pathname.endsWith('/a-url')) urlReads.push(url.search);
        if (url.pathname.endsWith('/b-file')) fileReads.push(url.search);
    });
    await start(page);
    await connect(page);
    await chooseTv(page, 'Favorites', 'shared');
    await expect
        .poll(async () =>
            Object.keys((await snapshot(page)).sharedFavoriteContexts).sort()
        )
        .toEqual(['a-url', 'b-file']);
    expect(urlReads).toEqual(['?view=meta']);
    expect(fileReads).toEqual(['', '']);
});

test('membership polls do not restart slow M3U hydration before a healthy later source', async ({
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
    const ids = ['b-slow', 'c-slow', 'd-healthy'];
    const urls = ids.map((id) => `${xtream}/${id}.m3u`);
    for (const [index, id] of ids.entries())
        await put(request, id, { url: urls[index] });
    const { instanceId } = await (
        await request.get(`${server}/v1/instance`)
    ).json();
    const auth = { ...headers, 'x-iptvnator-instance-id': instanceId };
    const channel = 'https://media.example/synthetic-channel';
    for (const id of ids) {
        const context = await (
            await request.get(`${server}/v1/favorites/sources/${id}`, {
                headers: auth,
            })
        ).json();
        const seeded = await request.post(`${server}/v1/favorites/operations`, {
            headers: auth,
            data: {
                address: {
                    instanceId,
                    scope: 'shared',
                    sourceId: id,
                    sourceIncarnation: context.sourceIncarnation,
                    content: await m3uFavoriteReference(channel),
                },
                operation: {
                    operationId: `synthetic-poll-${context.sourceIncarnation}`,
                    deviceId: 'synthetic-device',
                    expectedRevision: 0,
                    member: true,
                    snapshot: { title: 'Synthetic channel' },
                },
            },
        });
        expect(seeded.ok(), await seeded.text()).toBe(true);
    }
    await start(page);
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    await connect(page);
    const targets = new Map<string, string>();
    await page.route(`${backend}/provider-targets`, async (route) => {
        const response = await route.fetch();
        targets.set(
            (await response.json()).targetId,
            route.request().postDataJSON().url
        );
        await route.fulfill({ response });
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    const reads: string[] = [];
    await page.route(`${backend}/parse?**`, async (route) => {
        const url = targets.get(
            new URL(route.request().url()).searchParams.get('targetId')!
        );
        reads.push(url ?? 'unknown');
        if (url !== urls[2]) await gate;
        await route
            .fulfill({
                json: {
                    playlist: {
                        items: [{ name: 'Synthetic channel', url: channel }],
                    },
                },
            })
            .catch(() => undefined);
    });
    let contextReads = 0;
    await page.route(`${server}/v1/favorites/sources/d-healthy`, (route) => {
        contextReads++;
        return route.continue();
    });
    await page.clock.install();
    try {
        await chooseTv(page, 'Favorites', 'shared');
        await expect.poll(() => reads).toEqual([urls[0]]);
        await page.clock.runFor(35001);
        await expect.poll(() => reads).toEqual([urls[0], urls[1]]);
        const beforePoll = contextReads;
        await page.clock.runFor(25001);
        await expect.poll(() => contextReads).toBeGreaterThan(beforePoll);
        await page.clock.runFor(10001);
        await expect
            .poll(() => reads.filter((url) => url === urls[2]).length)
            .toBe(1);
        await expect
            .poll(async () =>
                Object.values((await snapshot(page)).sharedFavorites).some(
                    (entry) =>
                        entry.address.sourceId === ids[2] &&
                        entry.media?.providerId === channel
                )
            )
            .toBe(true);
        expect(reads.slice(0, 3)).toEqual(urls);
        await expect(
            page
                .getByRole('region', { name: 'Shared favorites' })
                .getByRole('status')
        ).toContainText('2 sources could not be refreshed');
    } finally {
        release();
    }
});
