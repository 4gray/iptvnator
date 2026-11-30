import { expect, test } from '@playwright/test';
import { m3uFavoriteReference } from '@iptvnator/shared/interfaces/favorites-sync';
import { backend, chooseTv, fillTvField, nav, start, xtream } from './helpers';
import { connect, headers, put, server, snapshot } from './library-fixtures';

for (const mode of ['normal', 'delivery', 'manual']) {
    const failDelivery = mode === 'delivery';
    const manual = mode === 'manual';
    test(
        manual
            ? 'manual refresh retires later M3U lookups queued by an older batch'
            : failDelivery
              ? 'a delivery failure reports before a held M3U batch finishes'
              : 'cold M3U favorites hydrate one playlist at a time after memberships arrive',
        async ({ page, request }) => {
            expect(
                (
                    await request.delete(`${server}/v1/playlists`, { headers })
                ).ok()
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
            const urls = [
                'https://media.example/one',
                'https://media.example/two',
            ];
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
                                content: await m3uFavoriteReference(
                                    urls[index]
                                ),
                            },
                            operation: {
                                operationId: `synthetic-membership-${context.sourceIncarnation}-${index}`,
                                deviceId: 'synthetic-device',
                                expectedRevision: 0,
                                member: true,
                                snapshot: {
                                    title: `Synthetic channel ${index}`,
                                },
                            },
                        },
                    }
                );
                expect(response.ok()).toBe(true);
            }
            await start(page);
            await fillTvField(
                page.getByLabel('IPTVnator backend URL'),
                backend
            );
            await page
                .getByRole('button', { name: 'Check and connect' })
                .click();
            const pane = await connect(page);
            let release!: () => void;
            const gate = new Promise<void>((resolve) => {
                release = resolve;
            });
            let active = 0;
            let peak = 0;
            let completed = 0;
            let unavailable = false;
            let reads = 0;
            let allowFresh = false;
            let releaseManual: () => void = () => undefined;
            await page.route(`${backend}/parse?**`, async (route) => {
                if (unavailable) return route.abort();
                const stale = manual && reads++ > 0 && !allowFresh;
                active++;
                peak = Math.max(peak, active);
                try {
                    await gate;
                    await route.fulfill({
                        json: {
                            playlist: {
                                items: stale
                                    ? []
                                    : urls.map((url, index) => ({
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
                            Object.keys((await snapshot(page)).sharedFavorites)
                                .length
                    )
                    .toBe(2);
                // Observe overlap while the first download remains paused.
                await page.waitForTimeout(500);
                expect(peak).toBe(1);
                if (manual) {
                    let blocked = false;
                    const manualGate = new Promise<void>((resolve) => {
                        releaseManual = resolve;
                    });
                    await page.route(`${server}/v1/instance`, async (route) => {
                        blocked = true;
                        await manualGate;
                        await route.continue();
                    });
                    const sharing = pane.getByRole('region', {
                        name: 'Shared favorites',
                    });
                    await sharing
                        .getByRole('button', {
                            name: 'Refresh favorites now',
                            exact: true,
                        })
                        .click();
                    await expect.poll(() => blocked).toBe(true);
                    release();
                    await expect.poll(() => completed).toBeGreaterThan(0);
                    await page.waitForTimeout(500);
                    expect(reads).toBe(1);
                    for (const entry of Object.values(
                        (await snapshot(page)).sharedFavorites
                    ))
                        expect(entry.m3uMissing).not.toBe(true);
                    await expect(sharing.getByRole('status')).not.toContainText(
                        'favorites unavailable'
                    );
                    allowFresh = true;
                    releaseManual();
                    await expect.poll(() => completed).toBe(3);
                    await expect(sharing.getByRole('status')).toHaveText(
                        'Synced'
                    );
                    return;
                }
                if (failDelivery) {
                    await page.route(
                        `${server}/v1/favorites/operations`,
                        (route) =>
                            route.fulfill({
                                status: 503,
                                json: {
                                    error: 'synthetic_failure',
                                    message: 'Synthetic delivery failure',
                                },
                            })
                    );
                    await nav(page, 'Movies');
                    await page.locator('.poster-card').first().click();
                    await page
                        .getByRole('button', {
                            name: '♡ Add to favorites',
                            exact: true,
                        })
                        .click();
                    await nav(page, 'Settings');
                    await page
                        .getByRole('tab', { name: 'Library & sync' })
                        .click();
                    const sharing = pane.getByRole('region', {
                        name: 'Shared favorites',
                    });
                    await expect(sharing.getByRole('alert')).toBeVisible();
                    await expect(sharing.getByRole('status')).toHaveText(
                        'Not synchronized'
                    );
                }
            } finally {
                release();
                releaseManual();
            }
            await expect.poll(() => completed).toBe(2);
            await expect(
                pane
                    .getByRole('region', { name: 'Shared favorites' })
                    .getByRole('status')
            ).toHaveText(failDelivery ? 'Not synchronized' : 'Synced');
            expect(peak).toBe(1);
            if (failDelivery) {
                for (const entry of Object.values(
                    (await snapshot(page)).sharedFavorites
                ).filter((entry) => entry.address.content.provider === 'm3u')) {
                    expect(entry.m3uMissing).toBe(false);
                    expect(entry.media).toBeDefined();
                }
                return;
            }
            unavailable = true;
            await pane
                .getByRole('region', { name: 'Shared favorites' })
                .getByRole('button', {
                    name: 'Refresh favorites now',
                    exact: true,
                })
                .click();
            const status = pane
                .getByRole('region', { name: 'Shared favorites' })
                .getByRole('status');
            await expect(status).toContainText('could not be refreshed');
            await expect(status).not.toContainText('favorites unavailable');
            for (const entry of Object.values(
                (await snapshot(page)).sharedFavorites
            )) {
                expect(entry.m3uMissing).toBe(false);
                expect(entry.media).toBeDefined();
            }
        }
    );
}
