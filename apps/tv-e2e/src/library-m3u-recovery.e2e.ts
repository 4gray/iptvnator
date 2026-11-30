import { expect, test } from '@playwright/test';
import { m3uFavoriteReference } from '@iptvnator/shared/interfaces/favorites-sync';
import { backend, chooseTv, fillTvField, nav, start, xtream } from './helpers';
import { connect, headers, put, server, snapshot } from './library-fixtures';

for (const mode of ['online', 'offline', 'inflight', 'manual']) {
    const offline = mode === 'offline';
    const manual = mode === 'manual';
    const inflight = mode === 'inflight' || manual;
    test(`saving a returning M3U channel refreshes its negative index immediately (${mode})`, async ({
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
        await put(request, 'returning-m3u', { url: `${xtream}/playlist.m3u` });
        await start(page);
        let available = false;
        const url = 'https://media.example/returning';
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        let releaseFresh!: () => void;
        const freshGate = new Promise<void>((resolve) => {
            releaseFresh = resolve;
        });
        let held = false,
            reads = 0;
        await page.route(`${backend}/parse?**`, async (route) => {
            const found = available;
            reads++;
            if (inflight && !held) {
                held = true;
                await gate;
            } else if (manual) await freshGate;
            await route.fulfill({
                json: {
                    playlist: {
                        items: found
                            ? [{ name: 'Synthetic returning channel', url }]
                            : [],
                    },
                },
            });
        });
        try {
            await fillTvField(
                page.getByLabel('IPTVnator backend URL'),
                backend
            );
            await page
                .getByRole('button', { name: 'Check and connect' })
                .click();
            const pane = await connect(page);
            const { instanceId } = await (
                await request.get(`${server}/v1/instance`)
            ).json();
            const favoriteHeaders = {
                ...headers,
                'x-iptvnator-instance-id': instanceId,
            };
            const context = await (
                await request.get(
                    `${server}/v1/favorites/sources/returning-m3u`,
                    {
                        headers: favoriteHeaders,
                    }
                )
            ).json();
            const seeded = await request.post(
                `${server}/v1/favorites/operations`,
                {
                    headers: favoriteHeaders,
                    data: {
                        address: {
                            instanceId,
                            scope: 'shared',
                            sourceId: 'returning-m3u',
                            sourceIncarnation: context.sourceIncarnation,
                            content: await m3uFavoriteReference(url),
                        },
                        operation: {
                            operationId: `synthetic-returning-channel-${context.sourceIncarnation}-${mode}`,
                            deviceId: 'synthetic-client',
                            expectedRevision: 0,
                            member: true,
                            snapshot: { title: 'Synthetic returning channel' },
                        },
                    },
                }
            );
            expect(seeded.ok()).toBe(true);
            await nav(page, 'Sources');
            await page
                .locator('.source-row')
                .filter({ hasText: 'Shared a-healthy' })
                .getByRole('button')
                .first()
                .click();
            await nav(page, 'Settings');
            await page.getByRole('tab', { name: 'Library & sync' }).click();
            await chooseTv(page, 'Favorites', 'shared');
            const sharing = pane.getByRole('region', {
                name: 'Shared favorites',
            });
            if (inflight) await expect.poll(() => held).toBe(true);
            else
                await expect(sharing.getByRole('status')).toContainText(
                    '1 server favorites unavailable'
                );
            available = true;
            if (manual) {
                await sharing
                    .getByRole('button', {
                        name: 'Refresh favorites now',
                        exact: true,
                    })
                    .click();
                release();
                await expect.poll(() => reads).toBe(2);
                expect(
                    Object.values((await snapshot(page)).sharedFavorites).find(
                        (entry) => entry.address.sourceId === 'returning-m3u'
                    )?.m3uMissing
                ).not.toBe(true);
                await expect(
                    sharing.getByRole('button', { name: /remove/i })
                ).toHaveCount(0);
                releaseFresh();
                await expect
                    .poll(
                        async () =>
                            Object.values(
                                (await snapshot(page)).sharedFavorites
                            ).find(
                                (entry) =>
                                    entry.address.sourceId === 'returning-m3u'
                            )?.media?.providerId
                    )
                    .toBe(url);
                return;
            }
            await nav(page, 'Sources');
            await page
                .locator('.source-row')
                .filter({ hasText: 'Shared returning-m3u' })
                .getByRole('button')
                .first()
                .click();
            await nav(page, 'TV');
            await page
                .getByRole('button', { name: /Synthetic returning channel/ })
                .first()
                .focus();
            const favorite = page.getByRole('button', {
                name: 'Favorite channel',
            });
            await expect(favorite).toHaveText('♡ Save channel');
            if (offline)
                await page.route(`${server}/**`, (route) =>
                    route.abort('failed')
                );
            await favorite.click();
            await expect(favorite).toHaveText('♥ Saved');
            await expect
                .poll(
                    async () =>
                        Object.values(
                            (await snapshot(page)).sharedFavorites
                        ).find(
                            (entry) =>
                                entry.address.sourceId === 'returning-m3u'
                        )?.m3uMissing
                )
                .toBe(false);
            if (inflight) {
                const before = reads;
                release();
                await expect.poll(() => reads).toBeGreaterThan(before);
            }
            await nav(page, 'Favorites');
            await page
                .getByRole('group', { name: 'Favorite type' })
                .getByRole('button', { name: /^TV/ })
                .click();
            await expect(
                page.getByRole('button', {
                    name: /Synthetic returning channel/,
                })
            ).toBeVisible();
        } finally {
            release();
            releaseFresh();
        }
    });
}
