import { expect, test } from '@playwright/test';
import { backend, chooseTv, fillTvField, nav, start, xtream } from './helpers';
import { connect, headers, put, server, snapshot } from './library-fixtures';
import type { UserData } from '@iptvnator/tv/util';

for (const conflictingArchive of [true, false])
    test(
        conflictingArchive
            ? 'a sparse catalog save cannot erase the identity of a different shared movie'
            : 'a sparse Saved action verifies replacement details before removing shared membership',
        async ({ page, request }) => {
            expect(
                (
                    await request.delete(`${server}/v1/playlists`, { headers })
                ).ok()
            ).toBe(true);
            await put(request, 'synthetic-identity', {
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
                    `${server}/v1/favorites/sources/synthetic-identity`,
                    {
                        headers: auth,
                    }
                )
            ).json();
            const known = {
                title: 'Synthetic shared movie',
                tmdbId: '100',
                releaseYear: '2020',
            };
            const seeded = await request.post(
                `${server}/v1/favorites/operations`,
                {
                    headers: auth,
                    data: {
                        address: {
                            instanceId,
                            scope: 'shared',
                            sourceId: context.sourceId,
                            sourceIncarnation: context.sourceIncarnation,
                            content: {
                                provider: 'xtream',
                                kind: 'movie',
                                id: '42',
                            },
                        },
                        operation: {
                            operationId: `synthetic-initial-membership-${conflictingArchive}`,
                            deviceId: 'synthetic-device',
                            expectedRevision: 0,
                            member: true,
                            snapshot: known,
                        },
                    },
                }
            );
            expect(seeded.ok()).toBe(true);
            let holdDetails = false;
            let blocked = false;
            let release!: () => void;
            const gate = new Promise<void>((resolve) => {
                release = resolve;
            });
            await start(page);
            await page.route('**/xtream?**', async (route) => {
                const action = new URL(route.request().url()).searchParams.get(
                    'action'
                );
                if (action === 'get_vod_streams')
                    return route.fulfill({
                        json: {
                            payload: [
                                {
                                    stream_id: 42,
                                    name: 'Synthetic sparse movie',
                                    container_extension: 'mp4',
                                },
                            ],
                        },
                    });
                if (action === 'get_vod_info') {
                    if (holdDetails && !blocked) {
                        blocked = true;
                        await gate;
                    }
                    return route.fulfill({
                        json: {
                            payload: {
                                info: {
                                    name: 'Synthetic sparse movie',
                                    ...(conflictingArchive
                                        ? {}
                                        : {
                                              tmdb: 300,
                                              releasedate: '2021-01-01',
                                          }),
                                },
                                movie_data: {
                                    stream_id: 42,
                                    container_extension: 'mp4',
                                },
                            },
                        },
                    });
                }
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
            await expect(
                pane
                    .getByRole('region', { name: 'Shared favorites' })
                    .getByRole('status')
            ).toHaveText('Synced');
            await page.evaluate(async (conflictingArchive) => {
                const db = await new Promise<IDBDatabase>((resolve) => {
                    const r = indexedDB.open('iptvnator-tv-user-data');
                    r.onsuccess = () => resolve(r.result);
                });
                await new Promise<void>((resolve, reject) => {
                    const tx = db.transaction('state', 'readwrite');
                    const store = tx.objectStore('state');
                    const r = store.get('user');
                    r.onsuccess = () => {
                        const saved = r.result as { data: UserData };
                        const source = saved.data.sources[0];
                        saved.data.favorites = conflictingArchive
                            ? [
                                  {
                                      id: JSON.stringify([
                                          source.id,
                                          'xtream',
                                          'movie',
                                          '42',
                                      ]),
                                      sourceId: source.id,
                                      providerId: '42',
                                      kind: 'movie',
                                      title: 'Synthetic archived movie',
                                      raw: { tmdb_id: 200 },
                                  },
                              ]
                            : [];
                        store.put(saved, 'user');
                    };
                    tx.oncomplete = () => resolve();
                    tx.onerror = tx.onabort = () =>
                        reject(new Error('Synthetic archive seed failed'));
                });
                db.close();
            }, conflictingArchive);
            await page.reload();
            await nav(page, 'Movies');
            holdDetails = !conflictingArchive;
            await page.locator('.poster-card').first().click();
            await expect(
                page.locator('[data-focus="favorite"]')
            ).toHaveAttribute('aria-pressed', String(!conflictingArchive));
            try {
                if (!conflictingArchive)
                    await expect.poll(() => blocked).toBe(true);
                await page.locator('[data-focus="favorite"]').click();
                await expect(page.getByRole('alert')).toContainText(
                    conflictingArchive
                        ? 'identity is ambiguous'
                        : 'identity changed'
                );
            } finally {
                release();
            }
            const saved = await snapshot(page);
            expect(saved.favorites).toHaveLength(conflictingArchive ? 1 : 0);
            if (conflictingArchive)
                expect(saved.favorites[0].raw.tmdb_id).toBe(200);
            expect(
                Object.values(saved.sharedFavorites)[0].record
            ).toMatchObject({
                pending: [],
                state: { member: true, revision: 1, snapshot: known },
            });
            const remote = await (
                await request.get(
                    `${server}/v1/favorites/sources/synthetic-identity/items`,
                    { headers: auth }
                )
            ).json();
            expect(remote.entries[0].state).toMatchObject({
                member: true,
                revision: 1,
                snapshot: known,
            });
        }
    );
