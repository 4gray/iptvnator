import { test, expect } from '@playwright/test';
import { fillTvField, chooseTv, backend, nav, start, xtream } from './helpers';
import { connect, headers, put, server, snapshot } from './library-fixtures';
test.beforeEach(async ({ request }) => {
    expect(
        (await request.delete(`${server}/v1/playlists`, { headers })).ok()
    ).toBe(true);
});

for (const archived of [false, true])
    test(`${archived ? 'An archived' : 'A catalog'} detail opened before source recreation cannot use the new source`, async ({
        page,
        request,
    }) => {
        const sourceId = 'recreated-catalog';
        const source = {
            serverUrl: xtream,
            username: 'user1',
            password: 'pass1',
        };
        await put(request, sourceId, source);
        await start(page);
        await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
        await page.getByRole('button', { name: 'Check and connect' }).click();
        const pane = await connect(page);
        await chooseTv(page, 'Favorites', 'shared');
        await expect(
            pane
                .getByRole('region', { name: 'Shared favorites' })
                .getByRole('status')
        ).toHaveText('Synced');
        const generation = async () =>
            (await snapshot(page)).sharedFavoriteContexts[sourceId]
                ?.sourceIncarnation;
        const previous = await generation();
        expect(previous).toBeTruthy();
        let replaced = false;
        if (archived) {
            await page.route('**/xtream?**', (route) => {
                const action = new URL(route.request().url()).searchParams.get(
                    'action'
                );
                if (action !== 'get_vod_info') return route.fallback();
                return route.fulfill({
                    json: {
                        payload: {
                            info: {
                                name: replaced
                                    ? 'Synthetic replacement detail'
                                    : 'Synthetic archived movie',
                            },
                            movie_data: {
                                stream_id: 1,
                                direct_source: `${xtream}/tv-test-media.webm`,
                            },
                        },
                    },
                });
            });
            const address = page.url();
            await page.route(address, (route) =>
                route.fulfill({
                    contentType: 'text/html',
                    body: '<!doctype html>',
                })
            );
            try {
                await page.goto(address);
            } finally {
                await page.unroute(address);
            }
            await page.evaluate(
                (sourceId) =>
                    new Promise<void>((resolve, reject) => {
                        const open = indexedDB.open('iptvnator-tv-user-data');
                        open.onsuccess = () => {
                            const db = open.result;
                            const tx = db.transaction('state', 'readwrite');
                            const store = tx.objectStore('state');
                            const read = store.get('user');
                            read.onsuccess = () => {
                                const saved = read.result;
                                const source = saved.data.sources.find(
                                    (entry: { libraryId?: string }) =>
                                        entry.libraryId === sourceId
                                );
                                const id = JSON.stringify([
                                    source.id,
                                    'xtream',
                                    'movie',
                                    '1',
                                ]);
                                const item = {
                                    id,
                                    viewingBaseId: id,
                                    sourceId: source.id,
                                    providerId: '1',
                                    kind: 'movie',
                                    title: 'Synthetic archived movie',
                                    raw: {
                                        stream_id: 1,
                                        container_extension: 'mp4',
                                    },
                                };
                                saved.data.favorites = [item];
                                saved.data.positions[id] = {
                                    item,
                                    seconds: 20,
                                    duration: 100,
                                    updated: 1,
                                };
                                store.put(saved, 'user');
                            };
                            tx.oncomplete = () => {
                                db.close();
                                resolve();
                            };
                            tx.onerror = () => {
                                db.close();
                                reject(
                                    new Error('Synthetic archive save failed')
                                );
                            };
                        };
                    }),
                sourceId
            );
            await page.reload();
            await nav(page, 'Favorites');
            await page
                .locator('.poster-card')
                .filter({ hasText: 'Synthetic archived movie' })
                .click();
        } else {
            await nav(page, 'Movies');
            await page.locator('.poster-card').first().click();
        }
        const save = page.getByRole('button', {
            name: archived ? '♥ Saved' : '♡ Add to favorites',
            exact: true,
        });
        await expect(save).toBeVisible();
        expect(
            (
                await request.delete(`${server}/v1/playlists/${sourceId}`, {
                    headers,
                })
            ).ok()
        ).toBe(true);
        replaced = true;
        await put(request, sourceId, source);
        if (archived) {
            const instanceId = (await snapshot(page)).library!.instanceId;
            const auth = { ...headers, 'x-iptvnator-instance-id': instanceId };
            const context = await (
                await request.get(
                    `${server}/v1/favorites/sources/${sourceId}`,
                    { headers: auth }
                )
            ).json();
            expect(
                (
                    await request.post(`${server}/v1/favorites/operations`, {
                        headers: auth,
                        data: {
                            address: {
                                instanceId,
                                scope: 'shared',
                                sourceId,
                                sourceIncarnation: context.sourceIncarnation,
                                content: {
                                    provider: 'xtream',
                                    kind: 'movie',
                                    id: '1',
                                },
                            },
                            operation: {
                                operationId: `synthetic-replacement-${context.sourceIncarnation}`,
                                deviceId: 'synthetic-device',
                                expectedRevision: 0,
                                member: true,
                                snapshot: {
                                    title: 'Synthetic replacement movie',
                                },
                            },
                        },
                    })
                ).ok()
            ).toBe(true);
        }
        await page.evaluate(() =>
            document.dispatchEvent(new Event('visibilitychange'))
        );
        await expect
            .poll(async () => {
                const current = await generation();
                return !!current && current !== previous;
            })
            .toBe(true);
        await page.locator('[data-focus="favorite"]').click();
        await expect(
            page.getByText(
                'The server source changed. Refresh favorites and select the item again.'
            )
        ).toBeVisible();
        if (archived) {
            const instanceId = (await snapshot(page)).library!.instanceId;
            const list = await (
                await request.get(
                    `${server}/v1/favorites/sources/${sourceId}/items`,
                    {
                        headers: {
                            ...headers,
                            'x-iptvnator-instance-id': instanceId,
                        },
                    }
                )
            ).json();
            expect(list.entries[0].state.member).toBe(true);
            const positions = (await snapshot(page)).positions;
            expect(
                Object.values(positions).some(
                    (progress) => progress.seconds === 20
                )
            ).toBe(true);
            const resume = page.getByRole('button', {
                name: 'Resume from 0:20 ▶',
            });
            await expect(resume).toBeVisible();
            await resume.click();
            await expect(
                page.getByText(
                    'Playback could not be resolved. Check the source and retry.'
                )
            ).toBeVisible();
            await expect(page.locator('.native-player.fullscreen')).toHaveCount(
                0
            );
            expect((await snapshot(page)).positions).toEqual(positions);
        } else expect((await snapshot(page)).sharedFavorites).toEqual({});
    });
