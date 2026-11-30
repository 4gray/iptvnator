import { expect, test } from '@playwright/test';
import { backend, chooseTv, fillTvField, nav, start, xtream } from './helpers';
import { connect, headers, put, server, snapshot } from './library-fixtures';

for (const retired of [false, true])
    test(`a recreated linked source reloads cached catalog rows before they can be saved (retired ${retired})`, async ({
        page,
        request,
    }) => {
        expect(
            (await request.delete(`${server}/v1/playlists`, { headers })).ok()
        ).toBe(true);
        const connection = {
            serverUrl: xtream,
            username: 'user1',
            password: 'pass1',
        };
        await put(request, 'synthetic-catalog', connection);
        let title = 'Synthetic original movie';
        let requests = 0;
        await start(page);
        await page.route('**/xtream?**', (route) => {
            const action = new URL(route.request().url()).searchParams.get(
                'action'
            );
            if (action === 'get_vod_streams') {
                requests++;
                return route.fulfill({
                    json: {
                        payload: [
                            {
                                stream_id: 42,
                                name: title,
                                container_extension: 'mp4',
                            },
                        ],
                    },
                });
            }
            if (action === 'get_vod_info')
                return route.fulfill({
                    json: {
                        payload: {
                            info: { name: title },
                            movie_data: {
                                stream_id: 42,
                                container_extension: 'mp4',
                            },
                        },
                    },
                });
            return route.fallback();
        });
        await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
        await page.getByRole('button', { name: 'Check and connect' }).click();
        const pane = await connect(page);
        await chooseTv(page, 'Favorites', 'shared');
        await expect(
            pane
                .getByRole('region', { name: 'Shared favorites' })
                .getByRole('status')
        ).toHaveText('Synced');
        const original = (await snapshot(page)).sharedFavoriteContexts[
            'synthetic-catalog'
        ];
        expect(original).toBeTruthy();
        await nav(page, 'Movies');
        await expect(page.locator('.poster-card').first()).toContainText(title);
        await page.waitForLoadState('networkidle');
        const previousRequests = requests;
        expect(
            (
                await request.delete(
                    `${server}/v1/playlists/synthetic-catalog`,
                    {
                        headers,
                    }
                )
            ).ok()
        ).toBe(true);
        if (retired) {
            await nav(page, 'Settings');
            await page
                .getByRole('tab', { name: 'Library & sync', exact: false })
                .click();
            await page
                .getByRole('region', { name: 'Shared favorites' })
                .getByRole('button', {
                    name: 'Refresh favorites now',
                    exact: true,
                })
                .click();
            await expect
                .poll(
                    async () =>
                        (await snapshot(page)).sharedFavoriteContexts[
                            'synthetic-catalog'
                        ]
                )
                .toBeUndefined();
            await nav(page, 'Movies');
            await expect(page.locator('.poster-card').first()).toContainText(
                title
            );
        }
        const lastCatalogRequest = requests;
        title = 'Synthetic replacement movie';
        await put(request, 'synthetic-catalog', connection);
        const next = await (
            await request.get(
                `${server}/v1/favorites/sources/synthetic-catalog`,
                {
                    headers: {
                        ...headers,
                        'x-iptvnator-instance-id': (await snapshot(page))
                            .library!.instanceId,
                    },
                }
            )
        ).json();
        expect(next.sourceIncarnation).not.toBe(original.sourceIncarnation);
        await nav(page, 'Settings');
        await page
            .getByRole('tab', { name: 'Library & sync', exact: false })
            .click();
        await page
            .getByRole('region', { name: 'Shared favorites' })
            .getByRole('button', {
                name: 'Refresh favorites now',
                exact: true,
            })
            .click();
        await expect
            .poll(
                async () =>
                    (await snapshot(page)).sharedFavoriteContexts[
                        'synthetic-catalog'
                    ]?.sourceIncarnation
            )
            .toBe(next.sourceIncarnation);
        await nav(page, 'Movies');
        await expect(page.locator('.poster-card').first()).toContainText(title);
        expect(requests).toBeGreaterThan(
            Math.max(previousRequests, lastCatalogRequest)
        );
        await page.locator('.poster-card').first().click();
        await page.locator('[data-focus="favorite"]').click();
        await expect
            .poll(async () =>
                Object.values((await snapshot(page)).sharedFavorites)
                    .filter((entry) => entry.record.state.member)
                    .map((entry) => entry.record.state.snapshot?.title)
            )
            .toEqual([title]);
    });
