import { expect, test } from '@playwright/test';
import { backend, chooseTv, fillTvField, nav, start, xtream } from './helpers';
import { connect, headers, put, server, snapshot } from './library-fixtures';

for (const mode of ['remote', 'retry', 'recreated', 'stale'])
    for (const initial of mode === 'recreated'
        ? [false]
        : mode === 'stale'
          ? [true]
          : [false, true])
        test(`favorite intent survives ${mode} context (initial ${initial})`, async ({
            page,
            request,
        }) => {
            expect(
                (
                    await request.delete(`${server}/v1/playlists`, { headers })
                ).ok()
            ).toBe(true);
            await put(request, 'synthetic-intent', {
                serverUrl: xtream,
                username: 'user1',
                password: 'pass1',
            });
            const { instanceId } = await (
                await request.get(`${server}/v1/instance`)
            ).json();
            const auth = { ...headers, 'x-iptvnator-instance-id': instanceId };
            const context = await (
                await request.get(
                    `${server}/v1/favorites/sources/synthetic-intent`,
                    { headers: auth }
                )
            ).json();
            const address = {
                instanceId,
                scope: 'shared',
                sourceId: context.sourceId,
                sourceIncarnation: context.sourceIncarnation,
                content: { provider: 'xtream', kind: 'movie', id: '42' },
            };
            const metadata = { title: 'Synthetic selected movie' };
            expect(
                (
                    await request.post(`${server}/v1/favorites/operations`, {
                        headers: auth,
                        data: {
                            address,
                            operation: {
                                operationId: `synthetic-seed-${context.sourceIncarnation}`,
                                deviceId: 'synthetic-device',
                                expectedRevision: 0,
                                member: initial,
                                snapshot: metadata,
                            },
                        },
                    })
                ).ok()
            ).toBe(true);
            await start(page);
            await page.route('**/xtream?**', (route) => {
                const action = new URL(route.request().url()).searchParams.get(
                    'action'
                );
                if (action === 'get_vod_streams')
                    return route.fulfill({
                        json: {
                            payload: [
                                {
                                    stream_id: 42,
                                    name: metadata.title,
                                    container_extension: 'mp4',
                                },
                            ],
                        },
                    });
                if (action === 'get_vod_info')
                    return route.fulfill({
                        json: {
                            payload: {
                                info: { name: metadata.title },
                                movie_data: {
                                    stream_id: 42,
                                    container_extension: 'mp4',
                                },
                            },
                        },
                    });
                return route.fallback();
            });
            await fillTvField(
                page.getByLabel('IPTVnator backend URL'),
                backend
            );
            await page
                .getByRole('button', { name: 'Check and connect' })
                .click();
            const pane = await connect(page);
            await chooseTv(page, 'Favorites', 'shared');
            const sharing = pane.getByRole('region', {
                name: 'Shared favorites',
            });
            await expect(sharing.getByRole('status')).toHaveText('Synced');
            await nav(page, 'Movies');
            await page.locator('.poster-card').first().click();
            await expect(
                page.locator('[data-focus="favorite"]')
            ).toHaveAttribute('aria-pressed', String(initial));
            if (mode === 'stale') {
                expect(
                    (
                        await request.delete(
                            `${server}/v1/playlists/synthetic-intent`,
                            { headers }
                        )
                    ).ok()
                ).toBe(true);
                await put(request, 'synthetic-intent', {
                    serverUrl: xtream,
                    username: 'user1',
                    password: 'pass1',
                });
                const next = await (
                    await request.get(
                        `${server}/v1/favorites/sources/synthetic-intent`,
                        { headers: auth }
                    )
                ).json();
                const seeded = await request.post(
                    `${server}/v1/favorites/operations`,
                    {
                        headers: auth,
                        data: {
                            address: {
                                ...address,
                                sourceIncarnation: next.sourceIncarnation,
                            },
                            operation: {
                                operationId: `synthetic-recreated-${next.sourceIncarnation}`,
                                deviceId: 'synthetic-device',
                                expectedRevision: 0,
                                member: true,
                                snapshot: { ...metadata, tmdbId: '100' },
                            },
                        },
                    }
                );
                expect(seeded.ok(), await seeded.text()).toBe(true);
                await page.evaluate(() =>
                    document.dispatchEvent(new Event('visibilitychange'))
                );
                await expect
                    .poll(
                        async () =>
                            (await snapshot(page)).sharedFavoriteContexts[
                                context.sourceId
                            ]?.sourceIncarnation
                    )
                    .toBe(next.sourceIncarnation);
                let releaseDetails!: () => void;
                const detailGate = new Promise<void>((resolve) => {
                    releaseDetails = resolve;
                });
                let held = false;
                await page.route('**/xtream?**', async (route) => {
                    if (
                        new URL(route.request().url()).searchParams.get(
                            'action'
                        ) !== 'get_vod_info'
                    )
                        return route.fallback();
                    if (!held) {
                        held = true;
                        await detailGate;
                    }
                    await route.fulfill({
                        json: {
                            payload: {
                                info: { tmdb: 100, name: metadata.title },
                                movie_data: {
                                    stream_id: 42,
                                    container_extension: 'mp4',
                                },
                            },
                        },
                    });
                });
                const outgoing: boolean[] = [];
                await page.route(
                    `${server}/v1/favorites/operations`,
                    (route) => {
                        outgoing.push(
                            route.request().postDataJSON().operation.member
                        );
                        return route.continue();
                    }
                );
                try {
                    await page.locator('[data-focus="favorite"]').click();
                    await expect.poll(() => held).toBe(true);
                    await page.keyboard.press('Escape');
                    await page.locator('.poster-card').first().click();
                    await expect(
                        page.locator('[data-focus="favorite"]')
                    ).toHaveAttribute('aria-pressed', 'true');
                    await page.locator('[data-focus="favorite"]').click();
                    releaseDetails();
                    await expect.poll(() => outgoing).toEqual([false]);
                } finally {
                    releaseDetails();
                }
                return;
            }
            let release!: () => void;
            const gate = new Promise<void>((resolve) => {
                release = resolve;
            });
            let blocked = false;
            let refuse = mode === 'retry';
            await page.route(
                `${server}/v1/favorites/sources/synthetic-intent`,
                async (route) => {
                    if (refuse) {
                        refuse = false;
                        return route.fulfill({ status: 403, body: '{}' });
                    }
                    if (!blocked) {
                        blocked = true;
                        await gate;
                    }
                    await route.continue();
                }
            );
            const outgoing: boolean[] = [];
            await page.route(`${server}/v1/favorites/operations`, (route) => {
                outgoing.push(route.request().postDataJSON().operation.member);
                return route.continue();
            });
            try {
                await page.locator('[data-focus="favorite"]').click();
                if (mode === 'retry')
                    await page
                        .getByRole('button', {
                            name: 'Retry saving shared favorite',
                        })
                        .click();
                await expect.poll(() => blocked).toBe(true);
                if (mode === 'retry') {
                    await page.locator('[data-focus="favorite"]').click();
                    release();
                    await expect
                        .poll(() => outgoing)
                        .toEqual([!initial, initial]);
                    return;
                }
                if (mode === 'recreated') {
                    expect(
                        (
                            await request.delete(
                                `${server}/v1/playlists/synthetic-intent`,
                                { headers }
                            )
                        ).ok()
                    ).toBe(true);
                    await put(request, 'synthetic-intent', {
                        serverUrl: xtream,
                        username: 'user1',
                        password: 'pass1',
                    });
                }
                if (mode !== 'recreated')
                    expect(
                        (
                            await request.post(
                                `${server}/v1/favorites/operations`,
                                {
                                    headers: auth,
                                    data: {
                                        address,
                                        operation: {
                                            operationId: `synthetic-remote-${context.sourceIncarnation}`,
                                            deviceId: 'synthetic-other-device',
                                            expectedRevision: 1,
                                            member: !initial,
                                            snapshot: metadata,
                                        },
                                    },
                                }
                            )
                        ).ok()
                    ).toBe(true);
                await nav(page, 'Settings');
                await page.getByRole('tab', { name: 'Library & sync' }).click();
                await sharing
                    .getByRole('button', {
                        name: 'Refresh favorites now',
                        exact: true,
                    })
                    .click();
                await expect
                    .poll(async () => {
                        const data = await snapshot(page);
                        return Object.values(data.sharedFavorites).find(
                            (entry) =>
                                entry.address.sourceId === context.sourceId &&
                                entry.address.sourceIncarnation ===
                                    data.sharedFavoriteContexts[
                                        context.sourceId
                                    ]?.sourceIncarnation
                        )?.record.state.member;
                    })
                    .toBe(mode === 'recreated' ? undefined : !initial);
                if (mode === 'recreated') {
                    await expect
                        .poll(
                            async () =>
                                (await snapshot(page)).sharedFavoriteContexts[
                                    context.sourceId
                                ]?.sourceIncarnation
                        )
                        .not.toBe(context.sourceIncarnation);
                    await nav(page, 'Movies');
                    await page.locator('.poster-card').first().click();
                    await expect(
                        page.locator('[data-focus="favorite"]')
                    ).toHaveAttribute('aria-pressed', 'false');
                    await page.locator('[data-focus="favorite"]').click();
                }
                release();
                await expect.poll(() => outgoing).toEqual([!initial]);
                await expect
                    .poll(async () => {
                        const list = await (
                            await request.get(
                                `${server}/v1/favorites/sources/synthetic-intent/items`,
                                { headers: auth }
                            )
                        ).json();
                        return list.entries[0]?.state.member;
                    })
                    .toBe(!initial);
            } finally {
                release();
            }
        });
